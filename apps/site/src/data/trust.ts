// Compliance and the basic controls, shared by the homepage and /security so the two never disagree.
// The audits are Polylane's (the company that runs Loglane Cloud), the same reports as on the trust center.
// The controls describe the open-source code, checked against loglane main on Dec 9 2026:
//   isolation         apps/api/src/engine/sql.ts: every telemetry query starts with the caller's workspace, and a query
//                     without one is refused; dashboards, alerts and settings live in the workspace's own Durable Object
//   hashed secrets    ingest tokens and API keys are stored as SHA-256 hashes, shown once (docs: concepts/tokens-and-keys)
//   scrubbing         Scrub secrets is on for every new dataset (docs: send-data/ingest-rules)
//   encryption        TLS on every Worker route; R2 encrypts every object at rest
export interface TrustItem {
  title: string;
  body: string;
  /** A Lucide icon, for an item with no logo. */
  icon?: string;
  logo?: { src: string; src2x?: string; alt: string; invertInLight?: boolean };
}

export const TRUST_ITEMS: TrustItem[] = [
  { title: "SOC 2 Type II", body: "Independently audited security controls.", logo: { src: "/logos/soc2-96.webp", src2x: "/logos/soc2-192.webp", alt: "AICPA SOC 2" } },
  {
    title: "ISO 27001:2022",
    body: "The international standard for information security management.",
    logo: { src: "/logos/iso-27001.svg", alt: "ISO 27001", invertInLight: true },
  },
  { title: "Encrypted in transit and at rest", body: "TLS to every Worker, and R2 encrypts every object it stores.", icon: "lock" },
  { title: "Data isolation", body: "Every query is limited to your workspace.", icon: "database" },
  { title: "Secrets shown once", body: "Tokens and API keys are stored as SHA-256 hashes.", icon: "key-round" },
  { title: "Scrubbed before storage", body: "Passwords, tokens and card numbers are masked as events arrive.", icon: "eraser" },
];
