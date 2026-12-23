import { DatabaseIcon } from "~/utils/icons";
import {
  avg,
  cacheQueries,
  count,
  databaseQueries,
  documentQueries,
  ERRORS,
  exists,
  httpApiQueries,
  host,
  inGroup,
  of,
  p95,
  p99,
  SPANS,
  serverHost,
  service,
  slowerThan,
  system,
  totalTime,
} from "./builders";

// Databases beyond the first set: other engines by their db.system.name, and managed databases by the address
// your services connect to, since their spans name the engine (postgresql, mysql) and not the vendor.

const COSMOS = [SPANS, system("cosmosdb", "azure.cosmosdb")];
const NEO4J = [SPANS, system("neo4j")];

export const DATABASE_SERVICES = inGroup(
  "Databases",
  service("mariadb", "MariaDB", { logo: "Mariadb", icon: DatabaseIcon, keywords: ["mysql", "sql", "database"] }, databaseQueries(system("mariadb"), "MariaDB")),
  service("cockroachdb", "CockroachDB", { logo: "Cockroachdb", icon: DatabaseIcon, keywords: ["postgres", "sql", "distributed", "database"] }, [
    ...databaseQueries(system("cockroachdb"), "CockroachDB"),
    {
      id: "retries",
      title: "Retryable errors",
      description: "Transactions CockroachDB asked to retry (SQLSTATE 40001), per query.",
      filters: [SPANS, system("cockroachdb"), ERRORS, { key: "db.response.status_code", type: "string", operation: "eq", value: "40001" }],
      groupBy: ["db.query.text"],
      top: count,
    },
  ]),
  service("oracle", "Oracle Database", { icon: DatabaseIcon, keywords: ["oracle", "sql", "database"] }, [
    ...databaseQueries(system("oracle.db", "oracle"), "Oracle"),
    {
      id: "ora-errors",
      title: "ORA errors",
      description: "Failed statements by ORA error code.",
      filters: [SPANS, system("oracle.db", "oracle"), ERRORS],
      groupBy: ["db.response.status_code"],
      top: count,
    },
  ]),
  service(
    "spanner",
    "Spanner",
    { logo: "GcpCloudSpanner", icon: DatabaseIcon, keywords: ["gcp", "google", "sql", "database"] },
    databaseQueries(system("gcp.spanner", "spanner"), "Spanner"),
  ),
  service(
    "redshift",
    "Redshift",
    { logo: "AwsRedshift", icon: DatabaseIcon, keywords: ["aws", "amazon", "warehouse", "sql"] },
    databaseQueries(system("aws.redshift", "redshift"), "Redshift"),
  ),
  service("trino", "Trino", { logo: "Trino", icon: DatabaseIcon, keywords: ["presto", "sql", "warehouse"] }, databaseQueries(system("trino"), "Trino")),
  service("snowflake", "Snowflake", { logo: "Snowflake", icon: DatabaseIcon, keywords: ["warehouse", "sql"] }, [
    ...databaseQueries(system("snowflake"), "Snowflake"),
    ...httpApiQueries(host("snowflakecomputing.com"), "Snowflake").slice(0, 3),
  ]),
  service("duckdb", "DuckDB", { logo: "Duckdb", icon: DatabaseIcon, keywords: ["olap", "sql"] }, databaseQueries(system("duckdb"), "DuckDB")),
  service("influxdb", "InfluxDB", { logo: "Influxdb", icon: DatabaseIcon, keywords: ["time series", "tsdb"] }, [
    ...databaseQueries(system("influxdb"), "InfluxDB"),
    ...httpApiQueries(host("influxdata.com"), "InfluxDB Cloud").slice(0, 3),
  ]),
  service("couchbase", "Couchbase", { logo: "Couchbase", icon: DatabaseIcon, keywords: ["nosql", "document", "database"] }, [
    ...documentQueries(system("couchbase"), "Couchbase"),
    {
      id: "n1ql",
      title: "Slowest SQL++ queries",
      description: "Couchbase queries by p99 duration.",
      filters: [SPANS, system("couchbase"), exists("db.query.text")],
      calculations: [p99, count],
      groupBy: ["db.query.text"],
      top: p99,
    },
  ]),
  service("couchdb", "CouchDB", { logo: "Couchdb", icon: DatabaseIcon, keywords: ["nosql", "document", "database"] }, documentQueries(system("couchdb"), "CouchDB")),
  service(
    "documentdb",
    "DocumentDB",
    { logo: "AwsDocumentdb", icon: DatabaseIcon, keywords: ["aws", "amazon", "mongo", "document"] },
    documentQueries(serverHost("docdb.amazonaws.com"), "DocumentDB"),
  ),
  service("aerospike", "Aerospike", { logo: "Aerospike", icon: DatabaseIcon, keywords: ["nosql", "key value"] }, cacheQueries([system("aerospike")], "Aerospike")),
  service("cosmosdb", "Cosmos DB", { logo: "AzureCosmosDb", icon: DatabaseIcon, keywords: ["azure", "microsoft", "nosql", "document"] }, [
    ...documentQueries(system("cosmosdb", "azure.cosmosdb"), "Cosmos DB"),
    {
      id: "request-units",
      title: "Request units by container",
      description: "The RUs each container consumes: what Cosmos DB bills and throttles by.",
      filters: [...COSMOS, exists("db.cosmosdb.request_charge")],
      calculations: [of("sum", "db.cosmosdb.request_charge"), of("avg", "db.cosmosdb.request_charge"), count],
      groupBy: ["db.collection.name", "db.operation.name"],
      top: of("sum", "db.cosmosdb.request_charge"),
    },
    {
      id: "throttling",
      title: "Throttled requests",
      description: "Requests refused with 429 for exceeding the provisioned RUs, per container.",
      filters: [...COSMOS, { key: "db.cosmosdb.status_code", type: "number", operation: "eq", value: "429" }],
      groupBy: ["db.collection.name"],
      top: count,
    },
    {
      id: "status-codes",
      title: "Status and sub-status codes",
      description: "Every Cosmos DB response by status and sub-status, over time.",
      filters: [...COSMOS, exists("db.cosmosdb.status_code")],
      groupBy: [
        ["db.cosmosdb.status_code", "number"],
        ["db.cosmosdb.sub_status_code", "number"],
      ],
    },
    {
      id: "regions",
      title: "Latency by region",
      description: "p95 per region the requests were served from.",
      filters: [...COSMOS, exists("db.cosmosdb.regions_contacted")],
      calculations: [p95, count],
      groupBy: ["db.cosmosdb.regions_contacted"],
      top: p95,
    },
  ]),
  service("neo4j", "Neo4j", { logo: "Neo4j", icon: DatabaseIcon, keywords: ["graph", "cypher", "database"] }, [
    ...databaseQueries(system("neo4j"), "Neo4j").filter((spec) => spec.id !== "busiest-tables"),
    {
      id: "slow-cypher",
      title: "Cypher over a second",
      description: "Cypher queries that took a second or more.",
      filters: [...NEO4J, slowerThan(1000)],
      calculations: [count, p99],
      groupBy: ["db.query.text"],
      top: count,
    },
  ]),
  service("aurora", "Aurora and RDS", { logo: "AwsAurora", icon: DatabaseIcon, keywords: ["aws", "amazon", "postgres", "mysql", "sql"] }, [
    ...databaseQueries(serverHost("rds.amazonaws.com"), "RDS"),
    {
      id: "instances",
      title: "Load by instance",
      description: "Queries and total time per cluster endpoint or instance: writer, readers, proxies.",
      filters: [SPANS, serverHost("rds.amazonaws.com")],
      calculations: [count, totalTime, p95],
      groupBy: ["server.address"],
      top: totalTime,
    },
  ]),
  service(
    "azure-sql",
    "Azure SQL Database",
    { logo: "AzureSqlDatabase", icon: DatabaseIcon, keywords: ["azure", "microsoft", "mssql", "sql"] },
    databaseQueries(serverHost("database.windows.net"), "Azure SQL"),
  ),
  service("supabase", "Supabase", { logo: "Supabase", icon: DatabaseIcon, keywords: ["postgres", "sql", "database"] }, [
    ...databaseQueries(serverHost("supabase.com"), "Supabase Postgres"),
    ...httpApiQueries(host("supabase.co"), "Supabase")
      .slice(0, 4)
      .map((spec) => ({ ...spec, id: `api-${spec.id}`, title: `API: ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}` })),
  ]),
  service("neon", "Neon", { logo: "Neon", icon: DatabaseIcon, keywords: ["postgres", "sql", "serverless", "database"] }, [
    ...databaseQueries(serverHost("neon.tech"), "Neon"),
    ...httpApiQueries(host("neon.tech"), "Neon")
      .slice(0, 4)
      .map((spec) => ({ ...spec, id: `http-${spec.id}`, title: `Serverless driver: ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}` })),
  ]),
  service("planetscale", "PlanetScale", { logo: "Planetscale", icon: DatabaseIcon, keywords: ["mysql", "vitess", "postgres", "sql", "database"] }, [
    ...databaseQueries(serverHost("psdb.cloud"), "PlanetScale"),
    ...httpApiQueries(host("psdb.cloud"), "PlanetScale")
      .slice(0, 4)
      .map((spec) => ({ ...spec, id: `http-${spec.id}`, title: `Serverless driver: ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}` })),
  ]),
  service("turso", "Turso", { logo: "Turso", icon: DatabaseIcon, keywords: ["libsql", "sqlite", "sql", "database"] }, [
    ...databaseQueries(system("libsql", "turso"), "Turso"),
    ...httpApiQueries(host("turso.io"), "Turso")
      .slice(0, 4)
      .map((spec) => ({ ...spec, id: `http-${spec.id}`, title: `Over HTTP: ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}` })),
  ]),
  service(
    "singlestore",
    "SingleStore",
    { logo: "Singlestore", icon: DatabaseIcon, keywords: ["mysql", "sql", "database"] },
    databaseQueries(serverHost("singlestore.com"), "SingleStore"),
  ),
  service("convex", "Convex", { logo: "Convex", icon: DatabaseIcon, keywords: ["database", "backend"] }, httpApiQueries(host("convex.cloud"), "Convex")),
);

export const CACHE_SERVICES = inGroup(
  "Caches",
  service("valkey", "Valkey", { logo: "Valkey", icon: DatabaseIcon, keywords: ["redis", "cache"] }, cacheQueries([system("valkey")], "Valkey")),
  service("elasticache", "ElastiCache", { logo: "AwsElasticache", icon: DatabaseIcon, keywords: ["aws", "amazon", "redis", "valkey", "memcached", "cache"] }, [
    ...cacheQueries([serverHost("cache.amazonaws.com")], "ElastiCache"),
    {
      id: "nodes",
      title: "Load by node",
      description: "Commands and total time per cluster node: one taking most of it holds a hot key.",
      filters: [SPANS, serverHost("cache.amazonaws.com")],
      calculations: [count, totalTime, avg],
      groupBy: ["server.address"],
      top: count,
    },
  ]),
  service(
    "azure-cache",
    "Azure Cache for Redis",
    { logo: "AzureCacheRedis", icon: DatabaseIcon, keywords: ["azure", "microsoft", "redis", "cache"] },
    cacheQueries([serverHost("redis.cache.windows.net")], "Azure Cache for Redis"),
  ),
  service("upstash", "Upstash", { logo: "Upstash", icon: DatabaseIcon, keywords: ["redis", "serverless", "cache", "qstash", "vector"] }, [
    ...httpApiQueries(host("upstash.io"), "Upstash"),
    ...cacheQueries([serverHost("upstash.io")], "Upstash Redis")
      .slice(0, 3)
      .map((spec) => ({ ...spec, id: `tcp-${spec.id}`, title: `Redis protocol: ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}` })),
  ]),
);
