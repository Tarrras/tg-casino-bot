-- Predictions («Прогнози») and car races («Жерсть») are hidden from the bot, without refunds (Taras, 2027-01-02).
-- No table or row is touched: bets that were still open stay open in casino.predict_bets, cars stay in casino.drive_cars.
-- Only the job that asked the function to settle predictions stops, because the function no longer has that route.
select cron.unschedule('casino-predict-tick');
