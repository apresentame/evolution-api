const pending = new Set<Promise<unknown>>();

// Work that nobody awaits but that a shutdown must not cut: what Meta was already told we received, and webhooks in flight.
export function trackPendingWork<T>(work: Promise<T>): Promise<T> {
  pending.add(work);
  const forget = () => pending.delete(work);
  work.then(forget, forget);
  return work;
}

// Resolves when nothing is pending, counting work started meanwhile, or after `timeoutMs`. Returns how many were left.
export async function drainPendingWork(timeoutMs: number): Promise<number> {
  const deadline = Date.now() + timeoutMs;

  while (pending.size && Date.now() < deadline) {
    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise((resolve) => setTimeout(resolve, deadline - Date.now())),
    ]);
  }

  return pending.size;
}
