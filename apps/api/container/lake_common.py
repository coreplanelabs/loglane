"""Request parsing and catalog access shared by the lake-ops scripts."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

TOKEN_ENV = "LAKE_CATALOG_TOKEN"
IDENTIFIER = re.compile(r"^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$")


class RequestError(ValueError):
    pass


@dataclass(frozen=True)
class TableTarget:
    key: str
    uri: str
    warehouse: str
    namespace: str
    table: str
    column: str


def parse_tables(raw: dict[str, Any]) -> tuple[TableTarget, ...]:
    tables_raw = raw.get("tables")
    if not isinstance(tables_raw, list) or len(tables_raw) == 0:
        raise RequestError("tables is empty")
    tables = []
    for t in tables_raw:
        if not isinstance(t, dict):
            raise RequestError("table entry must be an object")
        fields = {name: t.get(name) for name in ("key", "uri", "warehouse", "namespace", "table", "column")}
        for name, value in fields.items():
            if not isinstance(value, str) or not value:
                raise RequestError(f"table field {name} is required")
        for name in ("namespace", "table", "column"):
            if not IDENTIFIER.match(fields[name]):
                raise RequestError(f"invalid table {name}: {fields[name]!r}")
        tables.append(TableTarget(**fields))
    if len(tables) != 1:
        raise RequestError("exactly one table is required")
    return tuple(tables)


def load_table(target: TableTarget, token: str) -> Any:
    from pyiceberg.catalog.rest import RestCatalog

    catalog = RestCatalog(name=target.key, uri=target.uri, warehouse=target.warehouse, token=token)
    return catalog.load_table((target.namespace, target.table))
