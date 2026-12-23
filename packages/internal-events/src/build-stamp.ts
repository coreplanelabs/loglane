// Which build sent an event. Every worker binds its version metadata as
// CF_VERSION_METADATA; `loglane deploy` sets LOGLANE_COMMIT when it knows the checkout's commit.
export type BuildStampEnv = {
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  LOGLANE_COMMIT?: string;
  LOGLANE_WORKER?: string;
};

export type BuildStamp = {
  worker: string | null;
  version: string | null;
  versionTag: string | null;
  deployedAt: string | null;
  commit: string | null;
};

// The payload key the emitting build is stamped under, inside `data`.
export const BUILD_STAMP_KEY = "build";

export function buildStamp(env: BuildStampEnv, worker?: string): BuildStamp {
  const meta = env.CF_VERSION_METADATA;
  return {
    worker: worker ?? env.LOGLANE_WORKER ?? null,
    version: meta?.id ?? null,
    versionTag: meta?.tag || null,
    deployedAt: meta?.timestamp ?? null,
    commit: env.LOGLANE_COMMIT ?? null,
  };
}

// Prepended, and a payload's own `build` key is dropped, so the stamp stays authoritative.
export function withBuildStamp<T extends Record<string, unknown>>(data: T, stamp: BuildStamp): Omit<T, typeof BUILD_STAMP_KEY> & { [BUILD_STAMP_KEY]: BuildStamp } {
  const { [BUILD_STAMP_KEY]: _payloadOwned, ...rest } = data;
  return { [BUILD_STAMP_KEY]: stamp, ...rest };
}

export function getBuildStamp(event: { data: Record<string, unknown> }): BuildStamp | null {
  const stamp = event.data[BUILD_STAMP_KEY];
  return stamp && typeof stamp === "object" && !Array.isArray(stamp) ? (stamp as BuildStamp) : null;
}
