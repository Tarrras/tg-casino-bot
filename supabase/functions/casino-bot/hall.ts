import type { Bot } from "grammy";
import { config } from "./config.ts";
import { sql } from "./db.ts";
import { upsertPlayer } from "./players.ts";
import { appLink } from "./tablelink.ts";
import type { Reply, Who } from "./appgames.ts";

// 🏛 The group's 3D hall (miniapp/hall.html). Players walk around one room and see and hear each
// other through a Supabase Realtime topic; the games themselves run through the usual APIs.
// The server only decides who may enter: the topic has a random name (casino.halls) that goes
// out to group members alone.

const COVER = "https://tarrras.github.io/tg-casino-bot/hall/cover.jpg";

async function avatarSig(userId: number): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(config.botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`avatar:${userId}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

/** "<user id>/<signature>": the page adds it to .../casino-bot/avatar/ to load the photo. */
export const avatarKey = async (userId: number) => `${userId}/${await avatarSig(userId)}`;

export async function hallTopic(chatId: number): Promise<string> {
  await sql`insert into casino.halls (chat_id) values (${chatId}) on conflict (chat_id) do nothing`;
  const [row] = await sql<{ topic: string }[]>`select topic from casino.halls where chat_id = ${chatId}`;
  return row.topic;
}

export function hallApi() {
  return async (who: Who, action: string): Promise<Reply> => {
    if (action !== "state") return { status: 400, error: "bad action" };
    await upsertPlayer(who.user);
    const avatar = await avatarKey(who.user.id);
    // Without a group the hall still opens, just with nobody else in it.
    if (who.chatId === null) return { hall: { topic: null, avatar } };
    if (!(await who.member())) return { status: 403, alert: "Зал відкритий лише для учасників цієї групи" };
    return { hall: { topic: await hallTopic(who.chatId), avatar } };
  };
}

const AVATAR_PATH = /\/avatar\/(\d{1,16})\/([0-9a-f]{24})$/;
export const isAvatarPath = (path: string) => AVATAR_PATH.test(path);

/** GET .../casino-bot/avatar/<user id>/<signature>: the player's Telegram photo, for the avatar's face. */
export async function avatarResponse(bot: Bot, path: string): Promise<Response> {
  const headers = { "Access-Control-Allow-Origin": "*" };
  const m = AVATAR_PATH.exec(path);
  if (!m || (await avatarSig(Number(m[1]))) !== m[2]) return new Response("not found", { status: 404, headers });
  try {
    const { photos } = await bot.api.getUserProfilePhotos(Number(m[1]), { limit: 1 });
    const size = photos[0]?.find((p) => p.width >= 200) ?? photos[0]?.at(-1);
    if (size) {
      const file = await bot.api.getFile(size.file_id);
      const res = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
      if (res.ok) {
        return new Response(await res.arrayBuffer(), {
          headers: { ...headers, "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" },
        });
      }
    }
  } catch {
    // Never log the error: a failed file request may carry the bot token in its URL.
    console.error("avatar: photo not loaded");
  }
  return new Response("no photo", { status: 404, headers: { ...headers, "Cache-Control": "public, max-age=3600" } });
}

/** /hall: posts the entrance to the group's hall. */
export async function postHall(bot: Bot, chatId: number, replyTo?: number) {
  const caption = `🏛 <b>3D-зал нашої групи</b>\n\n` +
    `Заходь, ходи по залу, підходь до автоматів і столів. Усі, хто зайшов, бачать одне одного наживо, ` +
    `а з увімкненим 🎤 чують тих, хто поруч.\n\nБаланс і столи ті самі, що й у чаті.`;
  const other = {
    parse_mode: "HTML" as const,
    reply_markup: { inline_keyboard: [[{ text: "🏛 Зайти в зал", url: await appLink(chatId, "hl") }]] },
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  };
  try {
    await bot.api.sendPhoto(chatId, COVER, { caption, ...other });
  } catch {
    await bot.api.sendMessage(chatId, caption, other); // the picture is only decoration
  }
}
