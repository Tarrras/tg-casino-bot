-- Applied to Supabase PoriadApp-dev as migration "casino_bj_realtime_ping" (2026-12-17)
-- Mini App: tell open table screens that something changed. Only a ping goes out
-- (table id, status, time); the screen then asks the Edge Function for the safe state,
-- so the shoe and the dealer's hidden card never leave the server.
create or replace function casino.bj_tables_ping() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('id', new.id, 'status', new.status, 'at', extract(epoch from now())),
    'changed',
    'casino-bj-' || new.chat_id::text,
    false
  );
  return new;
exception when others then
  return new; -- a failed ping must never block a game move
end $$;

revoke all on function casino.bj_tables_ping() from public, anon, authenticated;

create trigger bj_tables_ping
after insert or update on casino.bj_tables
for each row execute function casino.bj_tables_ping();
