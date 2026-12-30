import { config } from "./config.ts";

// A Mini App link carries the group's chat id in `startapp`, plus a short signature so nobody can
// make a working link to a group's table without having seen it in that group.
// Format: t<chatId>_<16 hex>[_<game>], e.g. t-1001234567890_0a1b2c3d4e5f6a7b_rl (allowed chars: A-Za-z0-9_-).
// The optional game suffix (bj, sl, rl, cr, pm, hl, rc, dr) only picks the screen the Mini App opens on, so it is not signed.

async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const sign = async (chatId: number) => (await hmacHex(config.botToken, `table:${chatId}`)).slice(0, 16);

export async function tableParam(chatId: number, game?: string): Promise<string> {
  return `t${chatId}_${await sign(chatId)}${game ? `_${game}` : ""}`;
}

export async function appLink(chatId: number, game?: string): Promise<string> {
  return `${config.miniApp.link}?startapp=${await tableParam(chatId, game)}`;
}

/** Returns the chat id from a `startapp` value, or null if it is malformed or not signed by us. */
export async function parseTableParam(param: string | undefined): Promise<number | null> {
  const m = /^t(-?\d{1,20})_([0-9a-f]{16})(?:_[a-z]{1,8})?$/.exec(param ?? "");
  if (!m) return null;
  const chatId = Number(m[1]);
  if (!Number.isSafeInteger(chatId)) return null;
  return (await sign(chatId)) === m[2] ? chatId : null;
}

// Poker uses its own prefix and signature: p<chatId>_<16 hex>. The Mini App page sends poker
// links to poker.html; the signature differs from the blackjack one so links can't be swapped.
const signPoker = async (chatId: number) => (await hmacHex(config.botToken, `poker:${chatId}`)).slice(0, 16);

export async function pokerLink(chatId: number): Promise<string> {
  return `${config.miniApp.link}?startapp=p${chatId}_${await signPoker(chatId)}`;
}

export async function parsePokerParam(param: string | undefined): Promise<number | null> {
  const m = /^p(-?\d{1,20})_([0-9a-f]{16})$/.exec(param ?? "");
  if (!m) return null;
  const chatId = Number(m[1]);
  if (!Number.isSafeInteger(chatId)) return null;
  return (await signPoker(chatId)) === m[2] ? chatId : null;
}

/** The group of any Mini App link: a table link (t…) or a poker link (p…). */
export async function groupFromParam(param: string | undefined): Promise<number | null> {
  return (await parseTableParam(param)) ?? (await parsePokerParam(param));
}
