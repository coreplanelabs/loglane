import { TIMEZONE_COOKIE } from "~/plugins/timezone";
import { browserZone, displayZone, UTC, zoneTitle } from "~/utils/timezone";

// The zones the page can show times in, as the timeframe picker lists them: the viewer's own (named as
// "Pacific Standard Time (PST)") and UTC. Choosing one redraws every time on the page and is remembered.
export function useTimezone() {
  const cookie = useCookie<string | null>(TIMEZONE_COOKIE, { default: () => null, maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const own = import.meta.client ? browserZone() : displayZone.value;
  const options = computed(() => {
    const zones = own === UTC ? [UTC] : [own, UTC];
    return zones.map((zone) => ({ value: zone, label: zoneTitle(zone) }));
  });
  const zone = computed({
    get: () => displayZone.value,
    set: (next: string) => {
      displayZone.value = next;
      cookie.value = next;
    },
  });
  return { zone, options };
}
