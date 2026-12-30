-- 🐗 Boar races (race.ts): a player's own boar, races with bets, one big race every evening.
create table casino.boars (
  id bigint generated always as identity primary key,
  owner_id bigint not null unique references casino.players(telegram_id) on delete cascade, -- one boar per player
  name text not null check (char_length(name) between 2 and 16),
  coat smallint not null default 0 check (coat between 0 and 7),
  hat smallint not null default 0 check (hat between 0 and 6),
  level smallint not null default 0 check (level between 0 and 10),
  trained_on date,                 -- training is once per Kyiv day
  races integer not null default 0,
  wins integer not null default 0,
  podiums integer not null default 0,
  earned bigint not null default 0,
  last_race_at timestamptz,
  purse_day date,                  -- the last evening race; its prize money comes once a day, in one group
  created_at timestamptz not null default now()
);
alter table casino.boars enable row level security;
revoke all on casino.boars from anon, authenticated;

-- seed / finish never leave the server before the start; the page gets hash = sha256(seed) up front.
-- runners keep everything about the boars as it was when the race opened, so training later changes nothing.
create table casino.races (
  id bigint generated always as identity primary key,
  chat_id bigint not null,
  message_id bigint,
  reminder_id bigint,
  reminded boolean not null default false,
  kind text not null check (kind in ('quick', 'evening')),
  race_day date,                   -- evening races only: one per group and Kyiv day
  created_by bigint,
  status text not null default 'betting' check (status in ('betting', 'running', 'done', 'cancelled')),
  runners jsonb not null,
  bets jsonb not null default '[]'::jsonb,
  seed text not null,
  hash text not null,
  finish jsonb not null,           -- lanes in the order they finish
  prizes jsonb not null default '[]'::jsonb,
  starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'evening') = (race_day is not null))
);
create unique index races_one_running on casino.races (chat_id) where status in ('betting', 'running');
create unique index races_one_evening on casino.races (chat_id, race_day) where kind = 'evening';
create index on casino.races (chat_id, id desc);
alter table casino.races enable row level security;
revoke all on casino.races from anon, authenticated;

alter table casino.game_rounds drop constraint game_rounds_game_check;
alter table casino.game_rounds add constraint game_rounds_game_check
  check (game in ('slots', 'blackjack', 'duel', 'roulette', 'poker', 'crash', 'predict', 'race'));

-- Realtime: only "race <id> is now <status>" goes out, never the result.
create or replace function casino.races_ping() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('id', new.id, 'status', new.status, 'at', extract(epoch from now())),
    'changed',
    'casino-rc-' || new.chat_id::text,
    false
  );
  return new;
exception when others then
  return new; -- a failed ping must never block a bet or a payout
end $$;
revoke all on function casino.races_ping() from public, anon, authenticated;

create trigger races_ping
after insert or update on casino.races
for each row execute function casino.races_ping();

-- Every minute: call the Edge Function only when there is something to do: open tonight's race
-- (20:00–20:27 Kyiv, groups that played during the last 3 days), remind, start or settle one.
create or replace function casino.race_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  kyiv timestamp := now() at time zone 'Europe/Kyiv';
begin
  if exists (
    select 1 from casino.races
     where status = 'running'
        or (status = 'betting' and starts_at <= now() + interval '5 seconds')
        or (status = 'betting' and kind = 'evening' and not reminded and starts_at <= now() + interval '150 seconds')
  ) or (
    kyiv::time >= time '20:00' and kyiv::time < time '20:27' and exists (
      select 1 from casino.game_rounds g
       where g.chat_id < 0 and g.created_at > now() - interval '3 days'
         and not exists (select 1 from casino.races r where r.chat_id = g.chat_id and r.race_day = kyiv::date)
    )
  ) then
    perform net.http_post(
      url := 'https://ojadoyxeahepycpmjuvf.supabase.co/functions/v1/casino-bot/race-tick',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
end $$;
revoke all on function casino.race_tick() from public, anon, authenticated;

select cron.schedule('casino-race-tick', '* * * * *', 'select casino.race_tick()');
