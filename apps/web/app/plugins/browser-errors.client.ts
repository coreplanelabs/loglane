import { startBrowserErrors } from "~/utils/browser-errors";

export default defineNuxtPlugin((nuxtApp) => {
  const report = startBrowserErrors(useRuntimeConfig().public.browserErrorsDsn);
  // Vue and Nuxt catch these before they reach the window.
  nuxtApp.hook("vue:error", (error) => report(error));
  nuxtApp.hook("app:error", (error) => report(error));
});
