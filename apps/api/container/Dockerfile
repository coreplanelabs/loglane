# The lake-ops image: Python, PyIceberg and the expiry script only. It holds the catalog
# write token, so it runs nothing else.
FROM docker.io/library/python:3.12-slim-trixie AS base

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir "pyiceberg[pyarrow,pyiceberg-core]==0.12.0"

WORKDIR /app
COPY lake_common.py lake_expire.py lake_ops_server.py /app/

# The tests run against an in-memory SQLite catalog. Their packages stay in this stage.
FROM base AS test
RUN pip install --no-cache-dir "pyiceberg[sql-sqlite]==0.12.0" "pytest==8.4.2"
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
