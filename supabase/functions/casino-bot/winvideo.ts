import { type Api, InputFile } from "grammy";

// 🎬 A random TikTok video with a song about "додеп", sent to the chat after a bonus, a deposit or a jackpot.
// TikTok's search is closed to bots, but its public embed page of a sound lists popular videos made
// with that sound. So the bot picks one of the songs below and then a random live video with it.
// To add a song, open its sound page in TikTok and put the number from the end of its link here.
export const SONGS: readonly { id: string; name: string }[] = [
  { id: "7506681051685833478", name: "HAESHKA — Время додепа" },
  { id: "7505534353747348246", name: "SEVENTYSIX — Гимн депа" },
  { id: "7523621335801580304", name: "Если хочешь депнуть" },
  { id: "7495632932783015953", name: "KSB muzic — Деп" },
];

// Sent as a plain link when TikTok gives no list.
export const FALLBACK: readonly string[] = [
  "https://www.tiktok.com/@haeshkasound/video/7506681054309190918",
  "https://www.tiktok.com/@mdseventysix/video/7505534345164115222",
  "https://www.tiktok.com/@podrin92/video/7523621300183518471",
];

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const MAX_BYTES = 45 * 1024 * 1024; // Telegram takes up to 50 MB from a bot
// Real casinos advertise under these songs; the bot must not bring their ads into the group.
const ADS = /1\s*win|1\s*x\s*bet|x\s*bet|melbet|pin-?\s*up|vavada|mostbet|stake\.|промокод|реферал|t\.me\//i;

export interface WinVideo { url: string; author: string; file: string; width?: number; height?: number }

const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];

/** Reads the videos out of a TikTok embed page. Photo posts, private videos and casino ads are left out. */
export function parseVideos(html: string): WinVideo[] {
  const m = /<script id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return [];
  const pages = Object.values(JSON.parse(m[1])?.source?.data ?? {}) as { videoList?: Record<string, unknown>[] }[];
  return pages.flatMap((p) => p?.videoList ?? []).flatMap((v) => {
    const id = String(v.id ?? ""), author = String(v.authorUniqueId ?? ""), file = String(v.playAddr ?? "");
    const ok = /^\d+$/.test(id) && /^[\w.]+$/.test(author) && isTikTokFile(file) && !v.privateItem && !ADS.test(String(v.desc ?? ""));
    return ok ? [{ url: `https://www.tiktok.com/@${author}/video/${id}`, author, file, width: Number(v.width) || undefined, height: Number(v.height) || undefined }] : [];
  });
}

function isTikTokFile(link: string): boolean {
  try {
    const u = new URL(link);
    return u.protocol === "https:" && /(^|\.)tiktok(cdn|v)?(-[a-z]+)?\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

export async function findVideo(): Promise<WinVideo | null> {
  const res = await fetch(`https://www.tiktok.com/embed/music/${pick(SONGS).id}`, {
    headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`TikTok list: HTTP ${res.status}`);
  const videos = parseVideos(await res.text());
  return videos.length ? pick(videos) : null;
}

async function download(v: WinVideo): Promise<Uint8Array> {
  const res = await fetch(v.file, {
    headers: { "User-Agent": UA, Referer: "https://www.tiktok.com/" }, signal: AbortSignal.timeout(25_000),
  });
  const type = res.headers.get("content-type") ?? "", size = Number(res.headers.get("content-length") ?? 0);
  if (!res.ok || !type.startsWith("video/") || size > MAX_BYTES) {
    await res.body?.cancel();
    throw new Error(`TikTok file: HTTP ${res.status}, ${type}, ${size} bytes`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Sends a random video to the chat. Run it after the message about the money, without waiting for it:
 * it can take several seconds, and it never throws, so TikTok can't break a payout.
 */
export async function sendWinVideo(api: Api, chatId: number, replyTo?: number): Promise<void> {
  const reply = replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {};
  let url = pick(FALLBACK);
  try {
    const v = await findVideo();
    if (!v) throw new Error("TikTok list: no videos");
    url = v.url;
    await api.sendVideo(chatId, new InputFile(await download(v), "dodep.mp4"), {
      caption: `🎬 <a href="${v.url}">TikTok @${v.author}</a>`, parse_mode: "HTML", supports_streaming: true, width: v.width, height: v.height, ...reply,
    });
  } catch (e) {
    console.error("win video failed, sending a link:", e instanceof Error ? e.message : String(e));
    await api.sendMessage(chatId, `🎬 <a href="${url}">Пісня про додеп</a>`, {
      parse_mode: "HTML", link_preview_options: { url, prefer_large_media: true }, ...reply,
    }).catch((err) => console.error("win video link failed:", err instanceof Error ? err.message : String(err)));
  }
}
