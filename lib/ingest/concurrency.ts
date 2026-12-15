/**
 * Runs `fn` over `items` with at most `limit` in flight. Drive rate-limits per
 * user, and a course folder can hold 1000+ files; an unbounded Promise.all
 * trips the limit and every failed request looks like an unreadable file.
 */
export async function mapWithConcurrencyLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await fn(items[index]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
