import { pool } from "./db.js";
import { config } from "./config.js";

export interface Player {
  telegram_id: string; // bigint comes back as string from pg
  username: string | null;
  first_name: string | null;
  balance: string;
  last_bonus_at: Date | null;
}

export interface TgUser {
  id: number;
  username?: string;
  first_name: string;
}

/** Creates the player on first contact (with start balance) and refreshes their name. */
export async function upsertPlayer(user: TgUser, chatId?: number): Promise<Player> {
  const { rows } = await pool.query<Player>(
    `insert into casino.players (telegram_id, username, first_name, balance)
     values ($1, $2, $3, $4)
     on conflict (telegram_id) do update
       set username = excluded.username, first_name = excluded.first_name, updated_at = now()
     returning telegram_id, username, first_name, balance, last_bonus_at`,
    [user.id, user.username ?? null, user.first_name, config.startBalance],
  );
  if (chatId !== undefined && chatId < 0) {
    await pool.query(
      `insert into casino.group_members (chat_id, telegram_id) values ($1, $2) on conflict do nothing`,
      [chatId, user.id],
    );
  }
  return rows[0];
}

export type BonusResult =
  | { ok: true; balance: string }
  | { ok: false; nextAt: Date };

/** Gives the daily bonus atomically; refuses if the cooldown has not passed. */
export async function claimBonus(telegramId: number): Promise<BonusResult> {
  const { rows } = await pool.query<{ balance: string }>(
    `update casino.players
        set balance = balance + $2, last_bonus_at = now(), updated_at = now()
      where telegram_id = $1
        and (last_bonus_at is null or last_bonus_at < now() - make_interval(hours => $3))
      returning balance`,
    [telegramId, config.dailyBonus, config.bonusCooldownHours],
  );
  if (rows.length) return { ok: true, balance: rows[0].balance };
  const { rows: p } = await pool.query<{ last_bonus_at: Date }>(
    `select last_bonus_at from casino.players where telegram_id = $1`,
    [telegramId],
  );
  const last = p[0]?.last_bonus_at ?? new Date();
  return { ok: false, nextAt: new Date(last.getTime() + config.bonusCooldownHours * 3600_000) };
}

export async function groupLeaderboard(chatId: number, limit = 10) {
  const { rows } = await pool.query<{ first_name: string | null; username: string | null; balance: string }>(
    `select p.first_name, p.username, p.balance
       from casino.group_members m
       join casino.players p using (telegram_id)
      where m.chat_id = $1
      order by p.balance desc
      limit $2`,
    [chatId, limit],
  );
  return rows;
}
