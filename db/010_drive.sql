-- 🏎 «Жерсть», car races (drive.ts): the garage of a player and the races they drove.
create table casino.drive_players (
  telegram_id bigint primary key references casino.players(telegram_id) on delete cascade,
  car text not null,               -- the car they drive now
  created_at timestamptz not null default now()
);
alter table casino.drive_players enable row level security;
revoke all on casino.drive_players from anon, authenticated;

create table casino.drive_cars (
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  car text not null,               -- ids and prices are in miniapp/drive/garage.js
  color integer not null check (color between 0 and 16777215),
  finish smallint not null default 0 check (finish between 0 and 9),
  parts jsonb not null default '{}'::jsonb,   -- what is on the car: { slot: part id }
  stock jsonb not null default '[]'::jsonb,   -- everything bought for it: ["slot:part id"]
  bought_at timestamptz not null default now(),
  primary key (telegram_id, car)
);
alter table casino.drive_cars enable row level security;
revoke all on casino.drive_cars from anon, authenticated;

-- A race as the server gave it out (seed, car, parts), then what the player did in it (tape). The server drives it
-- again from these before it pays, in pieces: state is the race after `ticks` steps. Tape and state go when it is done.
create table casino.drive_runs (
  id bigint generated always as identity primary key,
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  chat_id bigint,                  -- the group it was opened from; track records are per group
  map text not null,
  car text not null,
  parts jsonb not null,
  seed integer not null,
  part numeric(3, 2) not null default 1, -- the part of the prize it pays: 1 for the first races of a day
  status text not null default 'open' check (status in ('open', 'checking', 'done', 'void')),
  tape jsonb,
  state text,
  ticks integer not null default 0,
  place smallint,
  time_ticks integer,              -- the player's race time, 60 ticks a second
  smash integer,
  prize bigint not null default 0,
  bonus bigint not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index drive_runs_one_open on casino.drive_runs (telegram_id) where status in ('open', 'checking');
create index on casino.drive_runs (telegram_id, finished_at desc) where status = 'done';
create index on casino.drive_runs (chat_id, map, time_ticks) where status = 'done';
alter table casino.drive_runs enable row level security;
revoke all on casino.drive_runs from anon, authenticated;
