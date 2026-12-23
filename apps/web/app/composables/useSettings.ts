import type { LoglaneSettings } from "~/utils/api-types";

// The deployment's settings: ingest endpoints, sign-in methods, retention and the query limit. They change
// only on a redeploy, so one read per page load serves every page.
export function useSettings() {
  const settings = useState<LoglaneSettings | null>("loglane-settings", () => null);
  const error = useState<string | null>("loglane-settings-error", () => null);
  const api = useApi();
  let request: Promise<LoglaneSettings | null> | null = null;

  async function load(force = false): Promise<LoglaneSettings | null> {
    if (settings.value && !force) return settings.value;
    request ??= api
      .settings()
      .then((value) => {
        settings.value = value;
        error.value = null;
        return value;
      })
      .catch((err) => {
        error.value = getApiError("Loglane could not load the settings.", err).message;
        return null;
      })
      .finally(() => {
        request = null;
      });
    return request;
  }

  return { settings, error, load };
}
