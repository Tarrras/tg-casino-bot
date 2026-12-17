import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";

export const DUEL_EXPIRE_MIN = 5;
export const DUEL_MIN = 100;

export interface Duel {
  id: number;
  chat_id: number;
  challenger_id: number;
  challenger_name: string;
  opponent_id: number | null;
  opponent_name: string | null;
  bet: number;
  status: "open" | "accepted" | "done" | "cancelled";
  created_at: Date;
}

interface Who { id: number; name: string }

function parse(row: Record<string, unknown>): Duel {
  return {
    ...(row as unknown as Duel),
    id: Number(row.id),
    chat_id: Number(row.chat_id),
    challenger_id: Number(row.challenger_id),
    opponent_id: row.opponent_id == null ? null : Number(row.opponent_id),
    bet: Number(row.bet),
  };
}

const expired = (d: Duel) => Date.now() - new Date(d.created_at).getTime() > DUEL_EXPIRE_MIN * 60_000;

export type CreateResult = { ok: true; duel: Duel } | { ok: false; error: string };

/** Creates a challenge and takes the challenger's stake right away. */
export function createDuel(chatId: number, me: Who, bet: number, target: Who | null): Promise<CreateResult> {
  return sql.begin(async (tx) => {
    if ((await debit(tx, me.id, bet)) === null) return { ok: false, error: "no_money" };
    const [row] = await tx`
      insert into casino.duels (chat_id, challenger_id, challenger_name, opponent_id, opponent_name, bet)
      values (${chatId}, ${me.id}, ${me.name}, ${target?.id ?? null}, ${target?.name ?? null}, ${bet})
      returning *`;
    return { ok: true, duel: parse(row) };
  }) as Promise<CreateResult>;
}

export async function setDuelMessage(id: number, messageId: number) {
  await sql`update casino.duels set message_id = ${messageId} where id = ${id}`;
}

export type AcceptResult = { ok: true; duel: Duel } | { ok: false; alert: string; duel?: Duel };

export function acceptDuel(id: number, me: Who): Promise<AcceptResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.duels where id = ${id} for update`;
    if (!row) return { ok: false, alert: "Дуель не знайдено" };
    const d = parse(row);
    if (d.status !== "open") return { ok: false, alert: "Цю дуель уже закрито" };
    if (expired(d)) {
      await credit(tx, d.challenger_id, d.bet);
      await tx`update casino.duels set status = 'cancelled', updated_at = now() where id = ${id}`;
      return { ok: false, alert: "Виклик прострочено, ставку повернуто", duel: { ...d, status: "cancelled" } };
    }
    if (d.challenger_id === me.id) return { ok: false, alert: "Не можна битися з собою 🙂" };
    if (d.opponent_id !== null && d.opponent_id !== me.id) return { ok: false, alert: "Виклик не тобі" };
    if ((await debit(tx, me.id, d.bet)) === null) return { ok: false, alert: "Недостатньо коштів для цієї ставки" };
    const [upd] = await tx`
      update casino.duels set status = 'accepted', opponent_id = ${me.id}, opponent_name = ${me.name}, updated_at = now()
       where id = ${id} returning *`;
    return { ok: true, duel: parse(upd) };
  }) as Promise<AcceptResult>;
}

export function cancelDuel(id: number, me: Who): Promise<{ alert: string; duel?: Duel }> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.duels where id = ${id} for update`;
    if (!row) return { alert: "Дуель не знайдено" };
    const d = parse(row);
    if (d.status !== "open") return { alert: "Цю дуель уже закрито" };
    const mine = d.challenger_id === me.id;
    const targeted = d.opponent_id === me.id;
    if (!mine && !targeted) return { alert: "Скасувати може лише автор або той, кого викликали" };
    await credit(tx, d.challenger_id, d.bet);
    const [upd] = await tx`update casino.duels set status = 'cancelled', updated_at = now() where id = ${id} returning *`;
    return { alert: mine ? "Виклик скасовано, ставку повернуто" : "Виклик відхилено", duel: parse(upd) };
  }) as Promise<{ alert: string; duel?: Duel }>;
}

/** Pays the winner both stakes (no house cut), or refunds both on a tie / failure. */
export function settleDuel(d: Duel, winnerId: number | null, rolls: unknown) {
  return sql.begin(async (tx) => {
    const pot = d.bet * 2;
    if (winnerId === null) {
      await credit(tx, d.challenger_id, d.bet);
      await credit(tx, d.opponent_id!, d.bet);
    } else {
      await credit(tx, winnerId, pot);
    }
    for (const pid of [d.challenger_id, d.opponent_id!]) {
      const payout = winnerId === null ? d.bet : pid === winnerId ? pot : 0;
      await recordRound(tx, { telegramId: pid, chatId: d.chat_id, game: "duel", bet: d.bet, payout, result: { duel: d.id, rolls } });
    }
    await tx`update casino.duels set status = 'done', result = ${tx.json(rolls as never)}, updated_at = now() where id = ${d.id}`;
  });
}
