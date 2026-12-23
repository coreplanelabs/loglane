"""HTTP front of the lake-ops container.

POST /expire takes a lake_expire request and answers with its result. The server is
single-threaded on purpose: one catalog commit runs at a time. The catalog token is read from
the container environment, which only the api Worker sets.
"""

from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Callable

import lake_expire
from lake_common import TOKEN_ENV, RequestError

MAX_BODY_BYTES = 1_000_000


ROUTES: dict[str, Callable[..., dict[str, Any]]] = {"/expire": lake_expire.run}


def handle(method: str, path: str, body: bytes, token: str | None, routes: dict[str, Callable[..., dict[str, Any]]] = ROUTES) -> tuple[int, dict[str, Any]]:
    if method == "GET" and path == "/health":
        return 200, {"ok": True}
    run = routes.get(path)
    if method != "POST" or run is None:
        return 404, {"error": "not found"}
    if len(body) > MAX_BODY_BYTES:
        return 413, {"error": "request too large"}
    try:
        raw = json.loads(body or b"null")
    except ValueError:
        return 400, {"error": "request is not JSON"}
    try:
        return 200, run(raw, token)
    except RequestError as error:
        return 400, {"error": str(error)}


class Handler(BaseHTTPRequestHandler):
    def _respond(self) -> None:
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(min(length, MAX_BODY_BYTES + 1)) if length else b""
        status, payload = handle(self.command, self.path, body, os.environ.get(TOKEN_ENV))
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = _respond
    do_POST = _respond

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - stdlib signature
        return


def main() -> None:
    HTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()


if __name__ == "__main__":
    main()
