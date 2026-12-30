-- 🔮 Fast predictions: rounds of 5 minutes, matches of the day. Results are checked every minute.
alter table casino.predict_bets
  add column category text,
  add column condition_id text, -- the market in Polymarket's order book, where results show up first
  add column token_id text;     -- the picked outcome there

alter table casino.predict_sync
  add column fast_at timestamptz not null default 'epoch',    -- last refresh of the short rounds
  add column settled_at timestamptz not null default 'epoch'; -- last check of results

-- Every minute while something that has started or ended waits for its result, else every 10 minutes.
create or replace function casino.predict_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from casino.predict_bets
     where status = 'open'
       and (extract(minute from now())::int % 10 = 0 or ends_at between now() - interval '4 hours' and now() + interval '5 seconds')
  ) then
    perform net.http_post(
      url := 'https://ojadoyxeahepycpmjuvf.supabase.co/functions/v1/casino-bot/predict-tick',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
end $$;
revoke all on function casino.predict_tick() from public, anon, authenticated;

select cron.schedule('casino-predict-tick', '* * * * *', 'select casino.predict_tick()');
