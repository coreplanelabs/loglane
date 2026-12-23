import datetime as dt
import json
from typing import Any

import pyarrow as pa
import pytest
from pyiceberg.catalog.sql import SqlCatalog
from pyiceberg.expressions import GreaterThanOrEqual
from pyiceberg.partitioning import PartitionField, PartitionSpec
from pyiceberg.schema import Schema
from pyiceberg.transforms import DayTransform
from pyiceberg.types import NestedField, StringType, TimestamptzType

import lake_expire
import lake_ops_server
from lake_common import RequestError

NOW = dt.datetime(2026, 12, 2, 4, 17, tzinfo=dt.timezone.utc)
FIRST_DAY = dt.datetime(2026, 11, 23, tzinfo=dt.timezone.utc)


def request(before: str = "2026-11-25", column: str = "__ingest_ts") -> dict[str, Any]:
    return {
        "before": before,
        "tables": [{"key": "telemetry", "uri": "unused", "warehouse": "unused", "namespace": "lake", "table": "events", "column": column}],
    }


def data_files(table: Any) -> set[str]:
    return {task.file.file_path for task in table.scan().plan_files()}


def test_expiry_drops_whole_old_days_and_keeps_newer_files(tmp_path: Any) -> None:
    catalog = SqlCatalog("expire", uri="sqlite:///:memory:", warehouse=f"file://{tmp_path}")
    catalog.create_namespace("lake")
    schema = Schema(NestedField(1, "id", StringType()), NestedField(2, "__ingest_ts", TimestamptzType()))
    spec = PartitionSpec(PartitionField(source_id=2, field_id=1000, transform=DayTransform(), name="ingest_day"))
    table = catalog.create_table("lake.events", schema=schema, partition_spec=spec)
    rows = [
        {"id": f"{day}-{hour}", "__ingest_ts": FIRST_DAY + dt.timedelta(days=day, hours=hour)}
        for day in range(10)
        for hour in (0, 12, 23)
    ]
    table.append(pa.Table.from_pylist(rows, schema=table.schema().as_arrow()))
    cutoff = dt.datetime(2026, 11, 25, tzinfo=dt.timezone.utc)
    kept_before = {task.file.file_path for task in table.scan(row_filter=GreaterThanOrEqual("__ingest_ts", lake_expire.before_micros(cutoff))).plan_files()}
    deps = lake_expire.Deps(load_table=lambda target, token: catalog.load_table((target.namespace, target.table)), now=lambda: NOW)

    result = lake_expire.run(request(), "token", deps)

    assert result == {"tables": [{"key": "telemetry", "ok": True, "deletedRows": 6}]}
    table.refresh()
    assert sorted(row["id"] for row in table.scan().to_arrow().to_pylist()) == sorted(row["id"] for row in rows if row["__ingest_ts"] >= cutoff)
    assert data_files(table) == kept_before
    with pytest.warns(UserWarning, match="did not match any records"):
        assert lake_expire.run(request(), "token", deps) == {"tables": [{"key": "telemetry", "ok": True, "deletedRows": 0}]}


@pytest.mark.parametrize(
    ("raw", "message"),
    [
        (request(before="2026-12-02"), "before must be at least one day in the past"),
        (request(before="2026-12-03"), "before must be at least one day in the past"),
        (request(before="2026-11-25T00:00:00Z"), "before must be a YYYY-MM-DD date"),
        (request(before="2026-11-31"), "before must be a YYYY-MM-DD date"),
        (request(column="workspaceId"), "the expiry column must be __ingest_ts"),
        ({**request(), "tables": request()["tables"] * 2}, "exactly one table is required"),
    ],
)
def test_expiry_refuses_unsafe_requests(raw: dict[str, Any], message: str) -> None:
    deps = lake_expire.Deps(load_table=lambda target, token: pytest.fail("the expiry loaded a table"), now=lambda: NOW)
    with pytest.raises(RequestError, match=message):
        lake_expire.run(raw, "token", deps)


def test_server_routes_expire_and_refuses_bad_requests() -> None:
    calls: list[str] = []
    routes = {"/expire": lambda raw, token: calls.append("/expire") or {"tables": []}}

    assert lake_ops_server.handle("POST", "/expire", json.dumps(request()).encode(), "token", routes) == (200, {"tables": []})
    assert lake_ops_server.handle("POST", "/purge", b"{}", "token", routes)[0] == 404
    assert calls == ["/expire"]
    assert lake_ops_server.handle("GET", "/expire", b"", "token", routes)[0] == 404
    assert lake_ops_server.handle("POST", "/expire", b"not json", "token", routes)[0] == 400
    assert lake_ops_server.handle("POST", "/expire", b"x" * (lake_ops_server.MAX_BODY_BYTES + 1), "token", routes)[0] == 413
    assert lake_ops_server.handle("POST", "/expire", json.dumps(request(before="2999-01-01")).encode(), "token")[0] == 400
