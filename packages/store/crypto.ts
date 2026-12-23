// Secrets kept in D1 (notification webhook URLs, share link tokens) are sealed with AES-256-GCM, so a copy
// of the database alone does not reveal them. The key comes from LOGLANE_SESSION_SECRET when the
// deployment has one, else from a random key the deployment keeps in KV, created on first use.

export interface SecretBoxEnv {
  KV: KVNamespace;
  LOGLANE_SESSION_SECRET?: string;
}

export interface Sealed {
  ciphertext: string;
  iv: string;
}

const KV_KEY = "secret-box:key";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

async function keyMaterial(env: SecretBoxEnv): Promise<string> {
  if (env.LOGLANE_SESSION_SECRET) return `session:${env.LOGLANE_SESSION_SECRET}`;
  const stored = await env.KV.get(KV_KEY);
  if (stored) return `kv:${stored}`;
  const fresh = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  await env.KV.put(KV_KEY, fresh);
  // Two isolates may race to create it; the one KV kept wins, and both read it back.
  return `kv:${(await env.KV.get(KV_KEY)) ?? fresh}`;
}

async function aesKey(env: SecretBoxEnv): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`loglane-secret-box|${await keyMaterial(env)}`));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(env: SecretBoxEnv, plaintext: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), encoder.encode(plaintext));
  return { ciphertext: toBase64(new Uint8Array(ciphertext)), iv: toBase64(iv) };
}

export async function open(env: SecretBoxEnv, sealed: Sealed): Promise<string> {
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, await aesKey(env), fromBase64(sealed.ciphertext));
  return decoder.decode(plaintext);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomToken(prefix: string, bytes = 24): string {
  const raw = toBase64(crypto.getRandomValues(new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${prefix}${raw}`;
}
