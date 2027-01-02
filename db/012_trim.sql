-- Predictions («Прогнози») and car races («Жерсть») leave the bot. Players get back what is still tied up there:
-- the stake of every open bet, and the full price of cars and parts bought. Prizes already won stay with the players.
-- No table is dropped. No game_rounds rows: a refund is not a bet, so it must not touch the daily jackpot.
-- Apply together with the release, in the quiet moment right after the new function is live.
do $$
declare
  other int;
begin
  perform 1 from casino.predict_bets where status = 'open' for update;
  update casino.players p set balance = p.balance + b.total, updated_at = now()
    from (select telegram_id, sum(stake) as total from casino.predict_bets where status = 'open' group by 1) b
   where p.telegram_id = b.telegram_id;
  update casino.predict_bets set status = 'refunded', payout = stake, settled_at = now() where status = 'open';

  -- Everything bought by 2027-01-02: one car and one spoiler («gorban» is the free gift car). Anything newer needs its price here first.
  select count(*) into other
    from casino.drive_cars c
    left join lateral jsonb_array_elements_text(c.stock) s(part) on true
   where (c.car not in ('gorban', 'mustang')) or (s.part is not null and s.part <> 'spoiler:street');
  if other > 0 then
    raise exception 'there are % purchases without a known price, add them before refunding', other;
  end if;
  update casino.players p set balance = p.balance + b.total, updated_at = now()
    from (
      select telegram_id, sum((car = 'mustang')::int * 180000 + (stock ? 'spoiler:street')::int * 5000) as total
        from casino.drive_cars group by 1
    ) b
   where p.telegram_id = b.telegram_id and b.total > 0;
end $$;

select cron.unschedule('casino-predict-tick');
