import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// The marketing site: static pages, served from Cloudflare's edge like the docs.
export default defineConfig({
  output: "static",
  devToolbar: { enabled: false },
  vite: { plugins: [tailwindcss()] },
});
