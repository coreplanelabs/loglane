import type { ErrorEvent } from "@sentry/browser";

// One page stuck in an error loop must not flood the dataset.
const MAX_EVENTS_PER_PAGE = 20;
const MAX_EARLY_ERRORS = 10;
const EXTENSION_URLS = [/^(?:chrome|moz|safari(?:-web)?)-extension:\/\//i];

// A share or snapshot link's token is in its path, and opens it to anyone.
const LINK_TOKEN = /(\/(?:shares?|snapshots?)\/)[^/?#\s"')]+/g;
const QUERY_VALUE = /([?&#][\w.-]+=)[^&#\s"')]+/g;
const CREDENTIAL = /\b(?:Bearer\s+\S+|ll[a-z]_[\w-]+)/g;

function redact(value: string): string {
  return value.replace(LINK_TOKEN, "$1[REDACTED]").replace(QUERY_VALUE, "$1[REDACTED]").replace(CREDENTIAL, "[REDACTED]");
}

/** Keeps what identifies a fault, and drops the page's query string, tokens, referrer and who was signed in. */
export function sanitizeBrowserError(event: ErrorEvent): ErrorEvent {
  const { user: _user, breadcrumbs: _breadcrumbs, extra: _extra, request, ...rest } = event;
  const userAgent = request?.headers?.["User-Agent"];
  return {
    ...rest,
    ...(event.message !== undefined && { message: redact(event.message) }),
    request: {
      ...(request?.url && { url: redact(request.url.replace(/[?#].*$/, "")) }),
      ...(userAgent && { headers: { "User-Agent": userAgent } }),
    },
    ...(event.exception && {
      exception: { values: event.exception.values?.map((exception) => ({ ...exception, ...(exception.value !== undefined && { value: redact(exception.value) }) })) },
    }),
  };
}

/**
 * Sends uncaught errors and unhandled rejections to a Sentry DSN, and returns a function for errors a framework caught.
 * The SDK loads in its own chunk, only when there is a DSN. Errors thrown before it arrives are held and sent.
 */
export function startBrowserErrors(dsn: string): (error: unknown) => void {
  if (!dsn) return () => {};

  const early: unknown[] = [];
  let capture = (error: unknown) => {
    if (early.length < MAX_EARLY_ERRORS) early.push(error);
  };
  const onError = (event: globalThis.ErrorEvent) => {
    // A resource that fails to load has no error object and is not a script fault.
    if (event.error != null) capture(event.error);
  };
  const onRejection = (event: PromiseRejectionEvent) => capture(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  void import("@sentry/browser")
    .then((Sentry) => {
      let sent = 0;
      Sentry.init({
        dsn,
        // Chosen by hand: the defaults also record clicks, console output, requests and sessions.
        defaultIntegrations: false,
        integrations: [
          Sentry.eventFiltersIntegration(),
          Sentry.globalHandlersIntegration(),
          Sentry.linkedErrorsIntegration(),
          Sentry.dedupeIntegration(),
          Sentry.httpContextIntegration(),
        ],
        denyUrls: EXTENSION_URLS,
        beforeSend: (event) => (sent++ < MAX_EVENTS_PER_PAGE ? sanitizeBrowserError(event) : null),
      });
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      capture = (error) => void Sentry.captureException(error, { mechanism: { handled: false, type: "generic" } });
      for (const error of early.splice(0)) capture(error);
    })
    // A blocked or missing chunk leaves the app as it was.
    .catch(() => {});

  return (error) => capture(error);
}
