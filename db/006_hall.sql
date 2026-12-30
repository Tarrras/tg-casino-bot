-- 3D hall: every group gets one shared room. Its Realtime topic has a random name that the
-- Edge Function hands out only to members of the group (hall.ts), so outsiders can't join it.
create table casino.halls (
  chat_id bigint primary key,
  topic text not null unique default 'casino-hall-' || gen_random_uuid()::text,
  created_at timestamptz not null default now()
);
alter table casino.halls enable row level security;
revoke all on casino.halls from anon, authenticated;

-- Every finished game of the group (chat, Mini App or hall) shows up in the room:
-- who played, what they staked and what they got. Nothing secret is in here.
create or replace function casino.game_rounds_hall_ping() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hall_topic text;
  player_name text;
begin
  select h.topic into hall_topic from casino.halls h where h.chat_id = new.chat_id;
  if hall_topic is null then
    return new;
  end if;
  select p.first_name into player_name from casino.players p where p.telegram_id = new.telegram_id;
  perform realtime.send(
    jsonb_build_object(
      'id', new.telegram_id, 'name', coalesce(player_name, 'Гравець'), 'game', new.game,
      'bet', new.bet, 'payout', new.payout, 'reels', new.result->'reels', 'mult', new.result->'mult',
      'app', coalesce(new.result->'app', 'false'::jsonb)
    ),
    'round',
    hall_topic,
    false
  );
  return new;
exception when others then
  return new; -- the show must never block a game or its money
end $$;

revoke all on function casino.game_rounds_hall_ping() from public, anon, authenticated;

create trigger game_rounds_hall_ping
after insert on casino.game_rounds
for each row execute function casino.game_rounds_hall_ping();
