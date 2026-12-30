import type { TransactionSql } from "postgres";
import { sql } from "./db.ts";

type Db = typeof sql | TransactionSql;

/** Takes `amount` from the player if they have enough. Returns new balance, or null if not enough. */
export async function debit(db: Db, telegramId: number, amount: number): Promise<number | null> {
  const rows = await db<{ balance: string }[]>`
    update casino.players set balance = balance - ${amount}, updated_at = now()
     where telegram_id = ${telegramId} and balance >= ${amount}
     returning balance`;
  return rows.length ? Number(rows[0].balance) : null;
}

export async function credit(db: Db, telegramId: number, amount: number): Promise<number> {
  const [row] = await db<{ balance: string }[]>`
    update casino.players set balance = balance + ${amount}, updated_at = now()
     where telegram_id = ${telegramId}
     returning balance`;
  return Number(row.balance);
}

export async function recordRound(
  db: Db,
  r: { telegramId: number; chatId: number; game: "slots" | "blackjack" | "duel" | "roulette" | "poker" | "crash" | "predict" | "race"; bet: number; payout: number; result: unknown },
) {
  await db`
    insert into casino.game_rounds (telegram_id, chat_id, game, bet, payout, result)
    values (${r.telegramId}, ${r.chatId}, ${r.game}, ${r.bet}, ${r.payout}, ${sql.json(r.result as never)})`;
}
