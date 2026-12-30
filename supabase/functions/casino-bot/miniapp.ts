import type { Bot } from "grammy";
import { config } from "./config.ts";
import { sql } from "./db.ts";
import * as bj from "./blackjack.ts";
import { handValue } from "./cards.ts";
import { upsertPlayer } from "./players.ts";
import { groupFromParam } from "./tablelink.ts";
import { rouletteApi, slotsApi, walletAction, type Who } from "./appgames.ts";
import { tableSync } from "./bot.ts";
import { crashApi, crashSync } from "./crashgame.ts";
import { jackpotStatus } from "./jackpot.ts";
import { hallApi } from "./hall.ts";
import { predictApi } from "./predictgame.ts";
import { raceApi, raceSync } from "./racegame.ts";
import { driveApi } from "./drivegame.ts";

// HTTP API for the Mini App games. One endpoint: POST .../casino-bot/app
// Body: { initData, game?, action?, bet?, kind?, amount?, auto?, count? }; game is bj (default), sl, rl, cr, pm (predictions), hl (3D hall), rc (boar races), dr (car races) or wallet. Who the player is comes only from Telegram's signed initData;
// which group comes from the signed startapp link. Every move goes through the same game code
// as the chat buttons, so the rules, the shoe and the balances are the same.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const INIT_DATA_MAX_AGE_SEC = 24 * 3600;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

interface TgUser { id: number; first_name: string; username?: string }

async function hmac(key: Uint8Array<ArrayBuffer> | string, msg: string): Promise<Uint8Array<ArrayBuffer>> {
  const raw: Uint8Array<ArrayBuffer> = typeof key === "string" ? new TextEncoder().encode(key) : key;
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Checks Telegram's signature on initData (core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app). */
export async function verifyInitData(initData: string): Promise<{ user: TgUser; startParam?: string } | null> {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac("WebAppData", config.botToken);
  if (hex(await hmac(secret, check)) !== hash) return null;
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > INIT_DATA_MAX_AGE_SEC) return null;
  try {
    const user = JSON.parse(params.get("user") ?? "") as TgUser;
    if (!Number.isSafeInteger(user.id)) return null;
    return { user, startParam: params.get("start_param") ?? undefined };
  } catch {
    return null;
  }
}

/** The table as players may see it: no shoe, and the dealer's second card hidden until the end. */
function safeTable(t: bj.Table) {
  const st = t.state;
  const done = t.status === "finished";
  const dealer = t.status === "lobby" ? [] : done ? st.dealer : [st.dealer[0], "?"];
  const turnSeat = t.status === "playing" ? st.seats[st.turn] : undefined;
  return {
    id: t.id,
    status: t.status,
    hostId: bj.hostOf(t)?.id ?? t.created_by,
    dealer,
    dealerTotal: dealer.length ? handValue(dealer.filter((c) => c !== "?")).total : 0,
    turnId: turnSeat?.id ?? null,
    turnDeadline: turnSeat && t.turn_started_at
      ? new Date(t.turn_started_at).getTime() + bj.TURN_TIMEOUT_SEC * 1000
      : null,
    seats: st.seats.map((s) => ({
      id: s.id, name: s.name, bet: s.bet, hand: s.hand, total: s.hand.length ? handValue(s.hand).total : 0,
      status: s.status, doubled: !!s.doubled, payout: s.payout ?? null, outcome: s.outcome ?? null,
    })),
  };
}

export async function isGroupMember(bot: Bot, chatId: number, userId: number): Promise<boolean> {
  try {
    const m = await bot.api.getChatMember(chatId, userId);
    return ["creator", "administrator", "member"].includes(m.status) || (m.status === "restricted" && m.is_member);
  } catch {
    return false;
  }
}

async function profileOf(userId: number) {
  const [row] = await sql<{ balance: string; free_spins: number; deposited_at: Date | null }[]>`
    select balance, free_spins, deposited_at from casino.players where telegram_id = ${userId}`;
  return {
    balance: row ? Number(row.balance) : null,
    freeSpins: row?.free_spins ?? 0,
    canDeposit: !row || row.deposited_at === null,
  };
}

type Action = "state" | "join" | "leave" | "deal" | "hit" | "stand" | "double" | "new";
const ACTIONS: Action[] = ["state", "join", "leave", "deal", "hit", "stand", "double", "new"];

export function miniApp(bot: Bot) {
  const sync = tableSync(bot);
  const slots = slotsApi(bot);
  const roulette = rouletteApi(bot);
  const crash = crashApi(bot, crashSync(bot));
  const hall = hallApi();
  const predict = predictApi(bot);
  const race = raceApi(raceSync(bot));
  const drive = driveApi(bot);

  /** Opens a new table in the group from the Mini App and posts it to the chat as well. */
  async function newTable(chatId: number, me: bj.Actor, bet?: number): Promise<string | undefined> {
    const r = await bj.openTable(chatId, me, bet);
    if (r.kind === "exists") return "Стіл уже відкритий";
    try {
      const view = await sync.view(r.table);
      const msg = await bot.api.sendMessage(chatId, view.text, { parse_mode: "HTML", reply_markup: view.keyboard });
      await bj.setMessageId(r.table.id, msg.message_id);
    } catch (e) {
      console.error("mini app: posting new table failed:", e instanceof Error ? e.message : String(e));
    }
    return r.alert;
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

    let body: { initData?: string; game?: string; action?: string; bet?: number; kind?: unknown; amount?: unknown; auto?: unknown; count?: unknown; [k: string]: unknown };
    try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }

    const auth = await verifyInitData(body.initData ?? "");
    if (!auth) return json({ ok: false, error: "auth", alert: "Відкрий Mini App з групи ще раз" }, 401);
    // Slots and the wallet work anywhere; table games need the group from a link posted in it.
    const group = await groupFromParam(auth.startParam);
    const game = body.game ?? "bj";
    const meOf = async () => ({ id: auth.user.id, name: auth.user.first_name, ...(await profileOf(auth.user.id)) });
    const common = {
      group: group !== null,
      topics: group === null ? null : { bj: `casino-bj-${group}`, rl: `casino-rl-${group}`, cr: `casino-cr-${group}`, rc: `casino-rc-${group}` },
      // The group's daily jackpot, shown above the games.
      jackpot: group === null ? null : await jackpotStatus(group).catch(() => null),
    };

    if (game !== "bj") {
      let member: boolean | undefined;
      const who: Who = {
        user: auth.user, chatId: group,
        member: async () => (member ??= group !== null && await isGroupMember(bot, group, auth.user.id)),
      };
      const action = String(body.action ?? "state");
      const out = game === "sl" ? await slots(who, action, body.bet, body.count)
        : game === "rl" ? await roulette(who, action, body)
        : game === "cr" ? await crash(who, action, body)
        : game === "pm" ? await predict(who, action, body)
        : game === "rc" ? await race(who, action, body)
        : game === "dr" ? await drive(who, action, body)
        : game === "hl" ? await hall(who, action)
        : game === "wallet" ? await walletAction(bot, who, action)
        : { status: 400, error: "bad game" };
      const { status, ...rest } = out;
      const ok = !status || status < 300;
      return json({ ok, ...rest, me: await meOf(), ...common, now: Date.now() }, status ?? 200);
    }

    const chatId = group;
    if (chatId === null) return json({ ok: false, error: "no_table", alert: "Блекджек грається в групі: відкрий стіл кнопкою під грою" }, 400);

    const action = (body.action ?? "state") as Action;
    if (!ACTIONS.includes(action)) return json({ ok: false, error: "bad action" }, 400);
    const me: bj.Actor = { id: auth.user.id, name: auth.user.first_name };

    let alert: string | undefined;
    if (action === "join" || action === "new") {
      if (!(await isGroupMember(bot, chatId, me.id))) {
        return json({ ok: false, alert: "Грати можуть лише учасники цієї групи" }, 403);
      }
      await upsertPlayer(auth.user, chatId);
    }

    const bet = Number(body.bet);
    let table = await bj.latestTable(chatId);
    if (action === "new") {
      alert = await newTable(chatId, me, Number.isInteger(bet) && bet > 0 ? bet : undefined);
      table = await bj.latestTable(chatId);
    } else if (action !== "state") {
      if (!table) return json({ ok: false, alert: "Стіл ще не відкрито" }, 404);
      let r: bj.ActionResult;
      switch (action) {
        case "join": r = await bj.join(table.id, me, bet); break;
        case "leave": r = await bj.leave(table.id, me); break;
        case "deal": r = await bj.deal(table.id, me); break;
        default: r = await bj.act(table.id, me, action);
      }
      alert = r.alert;
      if (r.table) {
        table = r.table;
        await sync.changed(r.table).catch((e) =>
          console.error("mini app: group redraw failed:", e instanceof Error ? e.message : String(e))
        );
      }
    }

    return json({
      ok: true,
      alert,
      me: await meOf(),
      ...common,
      topic: `casino-bj-${chatId}`,
      table: table ? safeTable(table) : null,
      betOptions: bj.BET_OPTIONS,
      maxSeats: bj.MAX_SEATS,
      now: Date.now(),
    });
  };
}
