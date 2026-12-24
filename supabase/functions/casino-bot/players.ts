import { sql } from "./db.ts";
import { config } from "./config.ts";

export interface Player {
  telegram_id: string;
  username: string | null;
  first_name: string | null;
  balance: string;
  last_bonus_at: Date | null;
  free_spins: number;
}

export interface TgUser {
  id: number;
  username?: string;
  first_name: string;
}

/** Creates the player on first contact (with start balance) and refreshes their name. */
export async function upsertPlayer(user: TgUser, chatId?: number): Promise<Player> {
  const [player] = await sql<Player[]>`
    insert into casino.players (telegram_id, username, first_name)
    values (${user.id}, ${user.username ?? null}, ${user.first_name})
    on conflict (telegram_id) do update
      set username = excluded.username, first_name = excluded.first_name, updated_at = now()
    returning telegram_id, username, first_name, balance, last_bonus_at, free_spins`;
  if (chatId !== undefined && chatId < 0) {
    await sql`
      insert into casino.group_members (chat_id, telegram_id)
      values (${chatId}, ${user.id}) on conflict do nothing`;
  }
  return player;
}

/** One-time deposit. Returns the new balance, or null if this player already deposited. */
export async function deposit(telegramId: number): Promise<string | null> {
  const rows = await sql<{ balance: string }[]>`
    update casino.players
       set balance = balance + ${config.depositAmount}, deposited_at = now(), updated_at = now()
     where telegram_id = ${telegramId} and deposited_at is null
     returning balance`;
  return rows.length ? rows[0].balance : null;
}

export type BonusResult =
  | { ok: true; balance: string; freeSpins: number }
  | { ok: false; nextAt: Date };

/** Daily bonus: money + free spins, once per cooldown. Atomic, so double clicks can't double it. */
export async function claimBonus(telegramId: number): Promise<BonusResult> {
  const rows = await sql<{ balance: string; free_spins: number }[]>`
    update casino.players
       set balance = balance + ${config.dailyBonus},
           free_spins = free_spins + ${config.dailyFreeSpins},
           last_bonus_at = now(), updated_at = now()
     where telegram_id = ${telegramId}
       and (last_bonus_at is null or last_bonus_at < now() - make_interval(hours => ${config.bonusCooldownHours}))
     returning balance, free_spins`;
  if (rows.length) return { ok: true, balance: rows[0].balance, freeSpins: rows[0].free_spins };
  const [p] = await sql<{ last_bonus_at: Date }[]>`
    select last_bonus_at from casino.players where telegram_id = ${telegramId}`;
  const last = p?.last_bonus_at ?? new Date();
  return { ok: false, nextAt: new Date(last.getTime() + config.bonusCooldownHours * 3600_000) };
}

/** Spends `count` free spins at once. Returns spins left, or null (nothing spent) if there are fewer. */
export async function useFreeSpins(telegramId: number, count: number): Promise<number | null> {
  const rows = await sql<{ free_spins: number }[]>`
    update casino.players set free_spins = free_spins - ${count}, updated_at = now()
     where telegram_id = ${telegramId} and free_spins >= ${count}
     returning free_spins`;
  return rows.length ? rows[0].free_spins : null;
}

/** Gives free spins back when the spin they paid for did not happen. */
export async function returnFreeSpins(telegramId: number, count: number): Promise<void> {
  await sql`
    update casino.players set free_spins = free_spins + ${count}, updated_at = now()
     where telegram_id = ${telegramId}`;
}

export function groupLeaderboard(chatId: number, limit = 10) {
  return sql<{ first_name: string | null; username: string | null; balance: string }[]>`
    select p.first_name, p.username, p.balance
      from casino.group_members m
      join casino.players p using (telegram_id)
     where m.chat_id = ${chatId}
     order by p.balance desc
     limit ${limit}`;
}
