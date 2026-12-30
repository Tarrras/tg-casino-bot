-- 🏎 The career of «Жерсть» (miniapp/drive/career.js): the best stars of a player on every stage.
create table casino.drive_career (
  telegram_id bigint not null references casino.players(telegram_id) on delete cascade,
  stage text not null,
  stars smallint not null check (stars between 1 and 3),
  won_at timestamptz not null default now(),
  primary key (telegram_id, stage)
);
alter table casino.drive_career enable row level security;
revoke all on casino.drive_career from anon, authenticated;
-- The stage a race was driven for; null for a free race. Track records count only free races.
alter table casino.drive_runs add column stage text, add column stars smallint not null default 0, add column reward bigint not null default 0;
