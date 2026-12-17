-- Applied to Supabase PoriadApp-dev as migration "casino_poker" (2026-12-17)
-- Poker: one table per group. The whole table (seats, chips, deck, board) is one jsonb state,
-- changed only by the Edge Function under a row lock.
create table casino.poker_tables (
  chat_id bigint primary key,
  message_id bigint,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table casino.poker_tables enable row level security;
revoke all on casino.poker_tables from anon, authenticated;

alter table casino.game_rounds drop constraint game_rounds_game_check;
alter table casino.game_rounds add constraint game_rounds_game_check
  check (game in ('slots', 'blackjack', 'duel', 'roulette', 'poker'));

-- Same as blackjack: only a "something changed" ping goes to Realtime (no cards); the screen
-- then asks the Edge Function for what this player may see.
create or replace function casino.poker_tables_ping() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('at', extract(epoch from now())),
    'changed',
    'casino-pk-' || new.chat_id::text,
    false
  );
  return new;
exception when others then
  return new; -- a failed ping must never block a game move
end $$;

revoke all on function casino.poker_tables_ping() from public, anon, authenticated;

create trigger poker_tables_ping
after insert or update of state on casino.poker_tables
for each row execute function casino.poker_tables_ping();
