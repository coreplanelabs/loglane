import { browserZone, displayZone, isValidZone, UTC } from "~/utils/timezone";

// Restores the zone the page shows times in from the `loglane-timezone` cookie: "UTC", or the viewer's own
// zone by name. The cookie lets the server render in the same zone the browser will, so times do not jump
// when the page hydrates. With no cookie (a first visit) times follow the browser's own zone, and the cookie
// is written for the next load; a viewer who chose their own zone and then travelled follows the new zone.
export const TIMEZONE_COOKIE = "loglane-timezone";

export default defineNuxtPlugin(() => {
  const cookie = useCookie<string | null>(TIMEZONE_COOKIE, { default: () => null, maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const stored = cookie.value && isValidZone(cookie.value) ? cookie.value : null;
  if (import.meta.server) {
    displayZone.value = stored ?? UTC;
    return;
  }
  const zone = stored === UTC ? UTC : browserZone();
  displayZone.value = zone;
  if (cookie.value !== zone) cookie.value = zone;
});
