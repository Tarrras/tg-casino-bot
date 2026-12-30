import { type Bot, InlineKeyboard } from "grammy";
import { config } from "./config.ts";
import * as d from "./drive.ts";
// @deno-types="./drivelib.d.ts"
import { CARS } from "../../../miniapp/drive/garage.js";
// @deno-types="./drivelib.d.ts"
import { FULL_RACES, LATER, PRIZES } from "../../../miniapp/drive/rules.js";
// @deno-types="./drivelib.d.ts"
import { MAPS } from "../../../miniapp/drive/maps.js";
// @deno-types="./drivelib.d.ts"
import { CHAPTERS, stageById } from "../../../miniapp/drive/career.js";
import { upsertPlayer } from "./players.ts";
import { appLink } from "./tablelink.ts";
import type { Reply, Who } from "./appgames.ts";

// 🏎 «Жерсть» in the chat and in the Mini App (miniapp/drive.html, game "dr"): the /drive message, the news about a
// fallen track record, and the API of the garage and the races.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
function background(p: Promise<unknown>) {
  const safe = p.catch((e) => console.error("drive background task failed:", e instanceof Error ? e.message : String(e)));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}
const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
const mapName = (id: string) => MAPS.find((m) => m.id === id)?.name ?? id, carName = (id: string) => CARS.find((c) => c.id === id)?.name ?? id;

export async function renderDrive(chatId: number): Promise<{ text: string; keyboard?: InlineKeyboard }> {
  const top = await d.drivers(chatId);
  return {
    text: [
      "🏎 <b>Жерсть, гонки без правил</b>",
      "",
      `${CARS.length} авто, ${MAPS.length} траси, тюнінг за гривні казино. Таранити, трощити й літати крізь лобове дозволено.`,
      `Перше авто в подарунок. У кар'єрі ${CHAPTERS.length} ліг, і кожен бос ставить на кін своє авто.`,
      `Перемога дає від ${fmt(PRIZES[0])} ₴, а що крутіше авто, то більший приз.`,
      ...(top.length ? ["", "<b>Найкращі водії групи</b>", ...top.map((p, i) => `${i + 1}. ${esc(p.first_name ?? "хтось")}: ${fmt(Number(p.won))} ₴, перемог ${p.wins} з ${p.races}`)] : []),
    ].join("\n"),
    keyboard: config.miniApp.enabled ? new InlineKeyboard().url("🏁 У гараж", await appLink(chatId, "dr")) : undefined,
  };
}

const str = (v: unknown) => (typeof v === "string" && v.length < 40 ? v : "");

export function driveApi(bot: Bot) {
  return async (who: Who, action: string, body: Record<string, unknown>): Promise<Reply> => {
    const uid = who.user.id;
    // Alone with the bot one can race, too; records and news belong to a group and need its member.
    const chatId = who.chatId !== null && who.chatId < 0 && (action === "enter" || action === "start" ? await who.member() : true) ? who.chatId : null;
    if (action === "check") {
      const id = Number(body.run);
      if (!Number.isSafeInteger(id)) return { status: 400, error: "bad run" };
      const r = await d.check(uid, id, body.tape);
      if (r.more || !r.result) return { more: r.more, alert: r.alert };
      if (r.result.beaten && chatId !== null) background(news(chatId, who.user.first_name, r.result));
      if (r.result.trophy && chatId !== null) background(bossNews(chatId, who.user.first_name, r.result));
      return { result: r.result, ...(await view(uid, chatId)) };
    }
    await upsertPlayer(who.user, chatId ?? undefined);
    let res: d.Done = {};
    if (action === "buy") res = await d.buyCar(uid, str(body.car));
    else if (action === "fit") res = await d.fitPart(uid, str(body.car), str(body.part));
    else if (action === "off") res = await d.takeOff(uid, str(body.car), str(body.slot));
    else if (action === "paint") res = await d.paint(uid, str(body.car), Number(body.color), Number(body.finish));
    else if (action === "start") {
      const r = await d.start(uid, chatId, str(body.car), str(body.map), str(body.stage) || undefined);
      return r.run ? { run: r.run } : { alert: r.alert };
    } else if (action !== "enter") return { status: 400, error: "bad action" };
    return { done: res.ok, alert: res.alert, ...(await view(uid, chatId)) };
  };

  async function view(uid: number, chatId: number | null) {
    const [garage, records] = await Promise.all([d.garage(uid), chatId === null ? [] : d.records(chatId, uid)]);
    return { garage, records, full: FULL_RACES, later: LATER };
  }

  async function bossNews(chatId: number, name: string, r: d.Result) {
    const league = CHAPTERS[stageById(r.stage)!.league];
    await bot.api.sendMessage(chatId, `🏆 <b>${esc(name)}</b> проходить лігу «${esc(league.name)}» у кар'єрі «Жерсті». ${esc(league.boss.name)} віддає своє авто: ${esc(carName(r.trophy!))}.`, {
      parse_mode: "HTML",
      ...(config.miniApp.enabled ? { reply_markup: new InlineKeyboard().url("🏁 Моя кар'єра", await appLink(chatId, "dr")) } : {}),
    });
  }

  async function news(chatId: number, name: string, r: d.Result) {
    await bot.api.sendMessage(chatId, `🏁 <b>${esc(name)}</b> забирає рекорд траси «${esc(mapName(r.map))}»: ${clock(r.time)}, авто ${esc(carName(r.car))}. Досі рекорд мав власника: ${esc(r.beaten!)}.`, {
      parse_mode: "HTML",
      ...(config.miniApp.enabled ? { reply_markup: new InlineKeyboard().url("🏁 Відібрати назад", await appLink(chatId, "dr")) } : {}),
    });
  }
}
