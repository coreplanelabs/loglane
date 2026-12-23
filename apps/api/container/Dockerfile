# The lake-ops image: Python, PyIceberg and the expiry script only. It holds the catalog
# write token, so it runs nothing else.
FROM docker.io/library/python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS base

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
# Every package is locked by hash. After changing a .in file, or the Python version, write the .txt files again in this folder:
#   uv pip compile requirements.in --universal --python-version 3.12 --generate-hashes --output-file requirements.txt
#   uv pip compile requirements-test.in --universal --python-version 3.12 --generate-hashes --output-file requirements-test.txt
COPY requirements.txt /tmp/
RUN pip install --no-cache-dir --require-hashes -r /tmp/requirements.txt

WORKDIR /app
COPY lake_common.py lake_expire.py lake_ops_server.py /app/

# The tests run against an in-memory SQLite catalog. Their packages stay in this stage.
FROM base AS test
COPY requirements-test.txt /tmp/
RUN pip install --no-cache-dir --require-hashes -r /tmp/requirements-test.txt
COPY lake_expire_test.py /app/
RUN cd /app && python -m pytest -q -p no:cacheprovider && touch /tmp/lake-ops-tests-passed

FROM base
COPY --from=test /tmp/lake-ops-tests-passed /tmp/lake-ops-tests-passed
RUN cd /app && python -c "import lake_ops_server, pyiceberg.catalog.rest, pyiceberg.expressions"

RUN useradd --system --uid 10001 lakeops
USER lakeops
EXPOSE 8080
ENV PORT=8080
CMD ["python", "/app/lake_ops_server.py"]
