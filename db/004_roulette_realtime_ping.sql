-- Applied to Supabase PoriadApp-dev as migration "casino_roulette_realtime_ping" (2026-12-17)
-- Mini App roulette: ping open screens when a round changes (bets, spin, result).
-- Everything in a round is public in the group anyway; the screen refetches it from the Edge Function.
create or replace function casino.roulette_rounds_ping() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('id', new.id, 'status', new.status, 'at', extract(epoch from now())),
    'changed',
    'casino-rl-' || new.chat_id::text,
    false
  );
  return new;
exception when others then
  return new; -- a failed ping must never block a bet or a spin
end $$;

revoke all on function casino.roulette_rounds_ping() from public, anon, authenticated;

create trigger roulette_rounds_ping
after insert or update on casino.roulette_rounds
for each row execute function casino.roulette_rounds_ping();
