"""Retention expiry of a day-partitioned lake table.

lake_ops_server.py calls run() for each POST /expire. The catalog token comes from the
LAKE_CATALOG_TOKEN environment variable.

Request:
  {"before": "2026-11-25",
   "tables": [{"key": "telemetry", "uri": "...", "warehouse": "...",
               "namespace": "loglane", "table": "events", "column": "__ingest_ts"}]}

Result:
  {"tables": [{"key": "telemetry", "ok": true, "deletedRows": 12} | {"key": "...", "ok": false, "error": "..."}]}

The delete removes every row whose partition column is earlier than the UTC midnight that starts
`before`. The table is partitioned by the day of that column, so the filter covers whole partitions
and PyIceberg drops their data files without a Parquet rewrite. A second run for the same cutoff
matches no rows and commits nothing.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Any, Callable

from lake_common import TOKEN_ENV, RequestError, TableTarget, load_table, parse_tables

PARTITION_COLUMN = "__ingest_ts"
MIN_AGE = dt.timedelta(days=1)


@dataclass(frozen=True)
class Request:
    before: dt.datetime
    table: TableTarget


@dataclass
class Deps:
    load_table: Callable[[TableTarget, str], Any]
    now: Callable[[], dt.datetime]


def default_deps() -> Deps:
    return Deps(load_table=load_table, now=lambda: dt.datetime.now(dt.timezone.utc))


def parse_request(raw: Any, now: dt.datetime) -> Request:
    if not isinstance(raw, dict):
        raise RequestError("request must be an object")
    before_raw = raw.get("before")
    if not isinstance(before_raw, str) or len(before_raw) != 10:
        raise RequestError("before must be a YYYY-MM-DD date")
    try:
        before = dt.datetime.combine(dt.date.fromisoformat(before_raw), dt.time(), dt.timezone.utc)
    except ValueError as error:
        raise RequestError("before must be a YYYY-MM-DD date") from error
    if before > now - MIN_AGE:
        raise RequestError("before must be at least one day in the past")
    (table,) = parse_tables(raw)
    if table.column != PARTITION_COLUMN:
        raise RequestError(f"the expiry column must be {PARTITION_COLUMN}")
    return Request(before=before, table=table)


def before_micros(before: dt.datetime) -> int:
    return (before - dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)) // dt.timedelta(microseconds=1)


def deleted_rows(table: Any, previous: set[int]) -> int:
    deleted = 0
    for snapshot in table.snapshots():
        if snapshot.snapshot_id in previous or snapshot.summary is None:
            continue
        props = snapshot.summary.additional_properties
        deleted += int(props.get("deleted-records", "0")) - int(props.get("added-records", "0"))
    return deleted


def expire_table(request: Request, token: str, deps: Deps) -> dict[str, Any]:
    from pyiceberg.expressions import LessThan

    table = deps.load_table(request.table, token)
    previous = {snapshot.snapshot_id for snapshot in table.snapshots()}
    # Integer literals bind to a timestamp column as microseconds since the epoch.
    table.delete(LessThan(request.table.column, before_micros(request.before)))
    table.refresh()
    return {"key": request.table.key, "ok": True, "deletedRows": deleted_rows(table, previous)}


def run(raw: Any, token: str | None, deps: Deps | None = None) -> dict[str, Any]:
    resolved = deps or default_deps()
    request = parse_request(raw, resolved.now())
    if not token:
        raise RequestError(f"{TOKEN_ENV} is not set")
    try:
        result = expire_table(request, token, resolved)
    except Exception as error:  # noqa: BLE001 - the caller reads the failure from the result
        result = {"key": request.table.key, "ok": False, "error": f"{type(error).__name__}: {error}"[:2000]}
    return {"tables": [result]}
