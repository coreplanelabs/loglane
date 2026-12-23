// @ts-expect-error Nitro ships this file without types, and its bundler resolves it.
import nitroWorker from "nitropack/presets/cloudflare/runtime/cloudflare-module";
import { uncachedFailure } from "./utils/uncached-failures";

type Fetch = (request: Request, env: unknown, context: unknown) => Promise<Response>;
const worker: { fetch: Fetch } = nitroWorker;

// The worker's entry: Nitro's own, except that a missing static file is never cached.
export default {
  ...worker,
  fetch: async (request: Request, env: unknown, context: unknown): Promise<Response> => uncachedFailure(await worker.fetch(request, env, context)),
};
