// deno test --allow-env --allow-read retry_test.ts
import { HttpError } from "grammy";
import { retryNetwork } from "./retry.ts";

async function calls(fails: number, error: Error) {
  let n = 0;
  const result = await retryNetwork(() => ++n <= fails ? Promise.reject(error) : Promise.resolve("sent"), [1, 1, 1])
    .catch(() => "failed");
  return `${result} after ${n}`;
}
function eq(got: string, want: string) {
  if (got !== want) throw new Error(`got "${got}", want "${want}"`);
}
const network = new HttpError("network", new Error("reset"));

Deno.test("a network failure is repeated until it works", async () => eq(await calls(2, network), "sent after 3"));
Deno.test("it gives up after the last try", async () => eq(await calls(9, network), "failed after 4"));
Deno.test("any other error is not repeated", async () => eq(await calls(9, new Error("chat not found")), "failed after 1"));
