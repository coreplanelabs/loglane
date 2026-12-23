// Where the site links to. The docs URL comes from the environment, so a preview can point at a local docs server.
export const GITHUB_URL = "https://github.com/coreplanelabs/loglane";
export const DISCORD_URL = "https://ply.link/discord";
export const DOCS_URL = (import.meta.env.PUBLIC_DOCS_URL as string | undefined) ?? "http://localhost:4321";
// The guide coding agents follow to sign someone up and get an API key (src/data/auth-guide.ts).
export const AUTH_GUIDE_URL = "https://loglane.dev/auth.md";
export const INSTALL = "bunx @coreplane/loglane install";
export const docs = (path = "") => `${DOCS_URL.replace(/\/$/, "")}${path}`;
// Loglane Cloud, the hosted version. Until it opens, its call to action points wherever PUBLIC_CLOUD_URL says (a waitlist, a form, a mailto).
export const CLOUD_URL = (import.meta.env.PUBLIC_CLOUD_URL as string | undefined) ?? "/#pricing";

// Polylane, the company behind Loglane and Loglane Cloud, and its legal and trust pages.
export const POLYLANE_URL = "https://polylane.com/?ref=loglane";
export const TRUST_CENTER_URL = "https://trust.polylane.com";
export const PRIVACY_URL = "https://polylane.com/privacy/";
export const TERMS_URL = "https://polylane.com/terms/";
export const SECURITY_EMAIL = "security@polylane.com";
export const ADVISORY_URL = `${GITHUB_URL}/security/advisories/new`;
