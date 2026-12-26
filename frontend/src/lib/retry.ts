/** Tries a request a few times before giving up, waiting a little longer each time. */
export async function withRetries<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (err) {
      if (i >= attempts || (err as { noRetry?: boolean }).noRetry) throw err;
      await new Promise((r) => setTimeout(r, 500 * i));
    }
  }
}
