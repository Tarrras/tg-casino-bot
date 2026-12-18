-- Applied to Supabase PoriadApp-dev as migration "casino_crash_jackpot" (2026-12-18)

-- ---------- 🚀 Crash ----------
-- One round at a time per group. seed / crash_cents never leave the server before the crash;
-- the page gets hash = sha256(seed) up front and the seed after the crash, to check the round.
create table casino.crash_rounds (
  id bigint generated always as identity primary key,
  chat_id bigint not null,
  message_id bigint,
  created_by bigint not null,
  status text not null default 'betting' check (status in ('betting', 'flying', 'crashed', 'cancelled')),
  bets jsonb not null default '[]'::jsonb,
  seed text not null,
  hash text not null,
  crash_cents integer not null check (crash_cents between 100 and 10000),
  starts_at timestamptz not null,
  crashed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index crash_one_running_round on casino.crash_rounds (chat_id) where status in ('betting', 'flying');
create index on casino.crash_rounds (chat_id, id desc);
alter table casino.crash_rounds enable row level security;
revoke all on casino.crash_rounds from anon, authenticated;

alter table casino.game_rounds drop constraint game_rounds_game_check;
alter table casino.game_rounds add constraint game_rounds_game_check
  check (game in ('slots', 'blackjack', 'duel', 'roulette', 'poker', 'crash'));

-- Realtime: only "round <id> is now <status>" goes out, never the crash point.
create or replace function casino.crash_rounds_ping() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('id', new.id, 'status', new.status, 'at', extract(epoch from now())),
    'changed',
    'casino-cr-' || new.chat_id::text,
    false
  );
  return new;
exception when others then
  return new; -- a failed ping must never block a bet or a cash-out
end $$;
revoke all on function casino.crash_rounds_ping() from public, anon, authenticated;

create trigger crash_rounds_ping
after insert or update on casino.crash_rounds
for each row execute function casino.crash_rounds_ping();

-- ---------- 💎 Daily group jackpot ----------
-- The pool is not a running counter: it is carry + 1% of every real bet (free spins excluded) made
-- in the group since `since`. So games never write to this table and never wait on it.
-- Every day at 21:00 Kyiv time the pool goes to a random player who bet since the last draw.
create table casino.group_jackpots (
  chat_id bigint primary key,
  carry numeric(16, 2) not null default 5000, -- starting pool + leftover kopecks of the last draw
  since timestamptz not null,
  next_draw_at timestamptz not null,
  last_winner_id bigint,
  last_winner_name text,
  last_amount bigint,
  last_draw_at timestamptz,
  last_players integer,
  updated_at timestamptz not null default now()
);
alter table casino.group_jackpots enable row level security;
revoke all on casino.group_jackpots from anon, authenticated;

create index if not exists game_rounds_chat_time on casino.game_rounds (chat_id, created_at);
create index if not exists game_rounds_time on casino.game_rounds (created_at);

-- The next 21:00 in Kyiv after `after` (DST-safe).
create or replace function casino.next_jackpot_draw(after timestamptz default now()) returns timestamptz
language sql stable set search_path = '' as $$
  select case when ((d + time '21:00') at time zone 'Europe/Kyiv') > after
              then ((d + time '21:00') at time zone 'Europe/Kyiv')
              else (((d + 1) + time '21:00') at time zone 'Europe/Kyiv') end
    from (select (after at time zone 'Europe/Kyiv')::date as d) s
$$;

-- Every minute: give each group that plays a jackpot row, and when a draw is due,
-- ask the Edge Function to run it (it picks the winner and announces it in the group).
create or replace function casino.jackpot_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into casino.group_jackpots (chat_id, since, next_draw_at)
  select distinct g.chat_id, now() - interval '24 hours', casino.next_jackpot_draw(now())
    from casino.game_rounds g
   where g.chat_id < 0 and g.created_at > now() - interval '10 minutes'
  on conflict (chat_id) do nothing;

  if exists (select 1 from casino.group_jackpots where next_draw_at <= now()) then
    perform net.http_post(
      url := 'https://ojadoyxeahepycpmjuvf.supabase.co/functions/v1/casino-bot/jackpot-tick',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
end $$;
revoke all on function casino.jackpot_tick() from public, anon, authenticated;

-- Groups that played during the last day take part in tonight's draw.
insert into casino.group_jackpots (chat_id, since, next_draw_at)
select distinct chat_id, now() - interval '24 hours', casino.next_jackpot_draw(now())
  from casino.game_rounds where chat_id < 0 and created_at > now() - interval '24 hours'
on conflict (chat_id) do nothing;

select cron.schedule('casino-jackpot-tick', '* * * * *', 'select casino.jackpot_tick()');
