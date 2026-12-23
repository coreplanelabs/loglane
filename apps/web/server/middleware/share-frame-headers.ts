import { defineEventHandler, getRequestURL, removeResponseHeader } from "h3";

// Route rules set `X-Frame-Options: DENY` on every response (nuxt.config.ts) and cannot unset it for
// /share/. Share pages are meant to be embedded, and their CSP `frame-ancestors *` already says so; a
// leftover DENY would still block them in browsers that read X-Frame-Options. Route rules run before
// server middleware, so this sees the header and removes it.
export default defineEventHandler((event) => {
  const { pathname } = getRequestURL(event);
  if (pathname === "/share" || pathname.startsWith("/share/")) removeResponseHeader(event, "x-frame-options");
});
