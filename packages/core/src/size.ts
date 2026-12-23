const encoder = new TextEncoder();

export function roughSize(obj: unknown): number {
  return encoder.encode(JSON.stringify(obj)).length;
}

export function exceedsSize(obj: unknown, limit = 64 * 1024): boolean {
  try {
    return roughSize(obj) > limit;
  } catch {
    return false;
  }
}

export function batchByMaxSize<T>(entries: T[], maxSize = 500 * 1024): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let currentSize = 0;
  for (const entry of entries) {
    const size = roughSize(entry);
    if (current.length > 0 && currentSize + size > maxSize) {
      batches.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(entry);
    currentSize += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
