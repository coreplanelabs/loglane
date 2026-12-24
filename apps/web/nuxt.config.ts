import { fileURLToPath } from "node:url";

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2025-01-15",
  modules: ["@nuxt/ui", "@vueuse/nuxt"],

  devtools: { enabled: false },

  // Set per deployment by NUXT_PUBLIC_BROWSER_ERRORS_DSN. Empty, the app reports no errors.
  runtimeConfig: { public: { browserErrorsDsn: "" } },

  app: {
    head: {
      htmlAttrs: { lang: "en" },
      link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
      meta: [{ name: "viewport", content: "width=device-width, initial-scale=1" }],
    },
  },

  // The ported primitives live under components/ui and are imported by path.
  components: [{ path: "~/components", extensions: [".vue"], ignore: ["ui/**"] }],

  // The vue-flow styles load app-level: importing CSS inside a component makes the ssr-styles inliner emit an
  // unresolved chunk reference under nuxt >= 4.5.
  css: ["~/assets/css/main.css", "vue-json-pretty/lib/styles.css", "@vue-flow/core/dist/style.css", "@vue-flow/core/dist/theme-default.css"],

  routeRules: {
    // The app is client-rendered: the server cannot render anything useful behind auth, and every workspace
    // page sits under its slug (/<slug>/explore), which only the client resolves. Links from before
    // workspaces (/explore, /settings/…) are sent to the current workspace by middleware/legacy-paths.global.ts.
    // Nothing may be framed except public share pages, which exist to be embedded. The token is in a share
    // page's URL, so it sends no Referer. Route rules merge (the most specific wins per header) and cannot
    // drop a header, so server/middleware/share-frame-headers.ts removes X-Frame-Options from /share/.
    "/**": { ssr: false, headers: { "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" } },
    "/share/**": { ssr: false, headers: { "content-security-policy": "frame-ancestors *", "referrer-policy": "no-referrer" } },
    // A snapshot's token is in its URL, so it sends no Referer.
    "/snapshot/**": { ssr: false, headers: { "referrer-policy": "no-referrer" } },
    "/fonts/**": { headers: { "cache-control": "public, max-age=31536000, immutable" } },
  },

  future: { compatibilityVersion: 5 },

  experimental: {
    typedPages: false,
    entryImportMap: false,
  },

  fonts: {
    families: [
      { name: "DM Sans", provider: "local", weights: [400, 500, 600, 700], global: true },
      { name: "DM Mono", provider: "local", weights: [400], global: true },
    ],
    providers: { adobe: false, bunny: false, fontshare: false, fontsource: false, google: false, googleicons: false },
  },

  icon: {
    // Marks Lucide does not have: app/assets/icons/<name>.svg is `i-loglane-<name>`.
    customCollections: [{ prefix: "loglane", dir: "./app/assets/icons" }],
    serverBundle: { collections: ["lucide"] },
    clientBundle: {
      scan: { globInclude: ["**/*.{vue,ts}"], globExclude: ["node_modules", ".nuxt", ".output", "dist"] },
      sizeLimitKb: 512,
    },
  },

  colorMode: { preference: "system", fallback: "light" },

  build: { transpile: ["@loglane/logos"] },

  nitro: {
    preset: "cloudflare_module",
    // Only for builds: the dev server has its own entry.
    ...(process.env.NODE_ENV === "production" && { entry: fileURLToPath(new URL("./server/worker.ts", import.meta.url)) }),
    cloudflare: { deployConfig: false, nodeCompat: true },
    prerender: { crawlLinks: false },
    rollupConfig: { output: { hoistTransitiveImports: false } },
  },

  vite: {
    build: { sourcemap: false, target: "esnext", chunkSizeWarningLimit: 2000 },
    optimizeDeps: { exclude: ["shiki"] },
  },

  typescript: { strict: true },
});
