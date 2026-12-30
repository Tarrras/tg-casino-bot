-- 🔮 Прогнози: bets in the game's ₴ on real events mirrored from Polymarket (predict.ts).
-- predict_events is only a cache of what the page shows; a bet keeps its own copy of everything
-- needed to show and settle it, so an event may leave the list while bets on it are still open.
create table casino.predict_events (
  id text primary key,               -- Polymarket event id
  slug text not null,
  category text not null,
  title text not null,
  title_uk text,
  image text,
  ends_at timestamptz,
  volume_24h numeric not null default 0,
  markets jsonb not null,            -- [{ id, label, outcomes, prices }], only what can be bet on
  listed boolean not null default true,
  synced_at timestamptz not null default now()
);

create table casino.predict_bets (
  id bigint generated always as identity primary key,
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  chat_id bigint not null,           -- the group, or the player's own id when bet outside a group
  event_id text not null,
  market_id text not null,           -- Polymarket market id
  outcome smallint not null check (outcome in (0, 1)),
  title text not null,
  pick text not null,
  stake bigint not null check (stake > 0),
  odds_cents integer not null check (odds_cents > 100),
  price_now numeric not null,        -- last seen chance of the picked outcome, 0..1
  ends_at timestamptz,
  status text not null default 'open' check (status in ('open', 'won', 'lost', 'refunded', 'sold')),
  payout bigint not null default 0 check (payout >= 0),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index on casino.predict_bets (market_id) where status = 'open';
create index on casino.predict_bets (telegram_id, id desc);
create index on casino.predict_bets (chat_id, id desc);

-- One row: when the last sync with Polymarket started and finished, so only one runs at a time.
create table casino.predict_sync (
  only_row boolean primary key default true check (only_row),
  started_at timestamptz not null default 'epoch',
  finished_at timestamptz not null default 'epoch'
);
insert into casino.predict_sync default values;

alter table casino.predict_events enable row level security;
alter table casino.predict_bets enable row level security;
alter table casino.predict_sync enable row level security;
revoke all on casino.predict_events, casino.predict_bets, casino.predict_sync from anon, authenticated;

alter table casino.game_rounds drop constraint game_rounds_game_check;
alter table casino.game_rounds add constraint game_rounds_game_check
  check (game in ('slots', 'blackjack', 'duel', 'roulette', 'poker', 'crash', 'predict'));

-- While anyone has an open bet, ask the Edge Function every 10 minutes to check the results.
create or replace function casino.predict_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from casino.predict_bets where status = 'open') then
    perform net.http_post(
      url := 'https://ojadoyxeahepycpmjuvf.supabase.co/functions/v1/casino-bot/predict-tick',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
end $$;
revoke all on function casino.predict_tick() from public, anon, authenticated;

select cron.schedule('casino-predict-tick', '*/10 * * * *', 'select casino.predict_tick()');
