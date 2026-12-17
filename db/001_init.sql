-- Applied to Supabase PoriadApp-dev as migration "casino_init" (2026-12-15)
create schema if not exists casino;
revoke all on schema casino from anon, authenticated;

create table casino.players (
  telegram_id bigint primary key,
  username text,
  first_name text,
  balance bigint not null default 1000 check (balance >= 0),
  last_bonus_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table casino.group_members (
  chat_id bigint not null,
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (chat_id, telegram_id)
);

create table casino.game_rounds (
  id bigint generated always as identity primary key,
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  chat_id bigint,
  game text not null check (game in ('slots','blackjack')),
  bet bigint not null check (bet > 0),
  payout bigint not null default 0 check (payout >= 0),
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on casino.game_rounds (telegram_id, created_at desc);

create table casino.blackjack_hands (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  chat_id bigint,
  bet bigint not null check (bet > 0),
  state jsonb not null,
  status text not null default 'active' check (status in ('active','finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index one_active_hand_per_player on casino.blackjack_hands (telegram_id) where status = 'active';

alter table casino.players enable row level security;
alter table casino.group_members enable row level security;
alter table casino.game_rounds enable row level security;
alter table casino.blackjack_hands enable row level security;
revoke all on all tables in schema casino from anon, authenticated;
