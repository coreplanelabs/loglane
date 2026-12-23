type Attributes = Record<string, string | number>;

interface DemoLogLine {
  at: number;
  level: "info" | "warn" | "error";
  message: string;
  attributes?: Attributes;
}

interface DemoSpanTree {
  name: string;
  start: number;
  end: number;
  kind?: "server";
  attributes?: Attributes;
  error?: string;
  logs?: DemoLogLine[];
  children?: DemoSpanTree[];
}

export interface DemoSpan {
  spanId: string;
  parentSpanId: string | null;
  name: string;
  kind: 2 | 3;
  startMs: number;
  endMs: number;
  attributes: Attributes;
  error?: string;
}

export interface DemoLog {
  spanId: string;
  atMs: number;
  level: DemoLogLine["level"];
  message: string;
  attributes: Attributes;
}

// One request of the demo: its own trace and request id, and times in milliseconds before the
// command runs, so the requests arrive in the order a shopper would make them.
export interface DemoRequest {
  index: number;
  spans: DemoSpan[];
  logs: DemoLog[];
}

const http = (method: string, url: string, status: number): Attributes => ({ "http.request.method": method, "url.full": url, "http.response.status_code": status });
const aws = (service: string, method: string): Attributes => ({ "rpc.system": "aws-api", "rpc.service": service, "rpc.method": method });
const db = (system: string, operation: string): Attributes => ({ "db.system": system, "db.operation.name": operation });
const queue = (system: string, destination: string): Attributes => ({
  "messaging.system": system,
  "messaging.operation.name": "publish",
  "messaging.destination.name": destination,
});
const route = (method: string, path: string, status: number): Attributes => ({
  "http.request.method": method,
  "http.route": path,
  "http.response.status_code": status,
  "cloud.provider": "cloudflare",
});

const stock = (start: number, end: number): DemoSpanTree => ({ name: "SELECT inventory", start, end, attributes: db("postgresql", "SELECT") });
const paymentIntent = (start: number, end: number, status: number, error?: string, logs?: DemoLogLine[]): DemoSpanTree => ({
  name: "POST /v1/payment_intents",
  start,
  end,
  attributes: http("POST", "https://api.stripe.com/v1/payment_intents", status),
  error,
  logs,
});

// A checkout on a Cloudflare Worker that calls AWS, Google Cloud, Azure and SaaS APIs, one span for
// each. The first card is declined and the retry succeeds, so the trace carries one error and still completes.
const CHECKOUT: DemoSpanTree = {
  name: "POST /api/checkout",
  start: 0,
  end: 1480,
  kind: "server",
  attributes: route("POST", "/api/checkout", 201),
  logs: [
    { at: 2, level: "info", message: "Checkout started" },
    { at: 1476, level: "info", message: "Order placed", attributes: { amount: 8450 } },
  ],
  children: [
    { name: "get SESSIONS", start: 4, end: 9, attributes: db("cloudflare-kv", "get") },
    { name: "SELECT carts", start: 12, end: 21, attributes: db("cloudflare-d1", "SELECT") },
    { name: "GET prices", start: 23, end: 26, attributes: db("redis", "GET") },
    stock(28, 60),
    { name: "GET /maps/api/geocode/json", start: 62, end: 110, attributes: http("GET", "https://maps.googleapis.com/maps/api/geocode/json", 200) },
    { name: "chat gpt-4o-mini", start: 112, end: 255, attributes: { "gen_ai.system": "az.ai.openai", "gen_ai.request.model": "gpt-4o-mini" } },
    paymentIntent(264, 450, 402, "card_declined: the card has insufficient funds", [
      { at: 449, level: "error", message: "Stripe declined the card, retrying with the saved card" },
    ]),
    paymentIntent(452, 690, 200),
    { name: "S3.PutObject", start: 704, end: 760, attributes: aws("S3", "PutObject") },
    { name: "order-events publish", start: 762, end: 790, attributes: queue("gcp_pubsub", "order-events") },
    { name: "Lambda.Invoke", start: 842, end: 1460, attributes: aws("Lambda", "Invoke") },
  ],
};

const ADD_ITEM: DemoSpanTree = {
  name: "POST /api/cart/items",
  start: 0,
  end: 96,
  kind: "server",
  attributes: route("POST", "/api/cart/items", 409),
  error: "OutOfStockError: sku_991 has no stock",
  logs: [{ at: 94, level: "warn", message: "Refused the item because it has no stock" }],
  children: [stock(9, 61)],
};

// A product page read from the edge caches, with a cache miss that falls through to the database.
const PRODUCT: DemoSpanTree = {
  name: "GET /api/products/:id",
  start: 0,
  end: 64,
  kind: "server",
  attributes: route("GET", "/api/products/:id", 200),
  logs: [{ at: 8, level: "info", message: "Cache miss, reading the product" }],
  children: [
    { name: "get PRODUCTS", start: 2, end: 6, attributes: db("cloudflare-kv", "get") },
    { name: "SELECT products", start: 9, end: 40, attributes: db("cloudflare-d1", "SELECT") },
    { name: "put PRODUCTS", start: 42, end: 58, attributes: db("cloudflare-r2", "put") },
  ],
};

// A search that embeds the query with OpenAI and looks it up in Pinecone.
const SEARCH: DemoSpanTree = {
  name: "GET /api/search",
  start: 0,
  end: 412,
  kind: "server",
  attributes: route("GET", "/api/search", 200),
  logs: [{ at: 409, level: "info", message: "Search returned 8 products" }],
  children: [
    { name: "POST /v1/embeddings", start: 6, end: 248, attributes: http("POST", "https://api.openai.com/v1/embeddings", 200) },
    { name: "POST /query", start: 252, end: 401, attributes: http("POST", "https://shop-products.svc.pinecone.io/query", 200) },
  ],
};

// The payment webhook that Stripe sends after the checkout, which queues the order for fulfilment.
const WEBHOOK: DemoSpanTree = {
  name: "POST /api/webhooks/stripe",
  start: 0,
  end: 58,
  kind: "server",
  attributes: route("POST", "/api/webhooks/stripe", 200),
  logs: [{ at: 55, level: "info", message: "Queued the order for fulfilment" }],
  children: [
    { name: "UPDATE orders", start: 4, end: 30, attributes: db("cloudflare-d1", "UPDATE") },
    { name: "fulfilment send", start: 33, end: 52, attributes: queue("cloudflare-queues", "fulfilment") },
  ],
};

const REQUESTS: Array<{ startsBeforeNowMs: number; tree: DemoSpanTree }> = [
  { startsBeforeNowMs: 12_000, tree: SEARCH },
  { startsBeforeNowMs: 10_000, tree: PRODUCT },
  { startsBeforeNowMs: 6_000, tree: ADD_ITEM },
  { startsBeforeNowMs: 3_000, tree: CHECKOUT },
  { startsBeforeNowMs: 1_000, tree: WEBHOOK },
];

export function demoRequests(): DemoRequest[] {
  return REQUESTS.map(({ startsBeforeNowMs, tree }, index) => {
    const spans: DemoSpan[] = [];
    const logs: DemoLog[] = [];
    const offset = -startsBeforeNowMs;
    const visit = (node: DemoSpanTree, parentSpanId: string | null) => {
      const spanId = `a1b2c3d4e5${index.toString(16).padStart(2, "0")}${spans.length.toString(16).padStart(4, "0")}`;
      spans.push({
        spanId,
        parentSpanId,
        name: node.name,
        kind: node.kind === "server" ? 2 : 3,
        startMs: offset + node.start,
        endMs: offset + node.end,
        attributes: node.attributes ?? {},
        error: node.error,
      });
      for (const line of node.logs ?? []) logs.push({ spanId, atMs: offset + line.at, level: line.level, message: line.message, attributes: line.attributes ?? {} });
      for (const child of node.children ?? []) visit(child, spanId);
    };
    visit(tree, null);
    logs.sort((a, b) => a.atMs - b.atMs);
    return { index, spans, logs };
  });
}
