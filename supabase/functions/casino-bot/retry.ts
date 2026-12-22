import { HttpError } from "grammy";

/**
 * Repeats a Telegram call that failed on the network, for messages nobody can ask for again.
 * An answer from Telegram with an error (GrammyError) is final and is not repeated.
 */
export async function retryNetwork<T>(call: () => Promise<T>, waits: readonly number[] = [1000, 3000, 8000]): Promise<T> {
  for (const ms of waits) {
    try {
      return await call();
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await new Promise((r) => setTimeout(r, ms));
    }
  }
  return await call();
}
