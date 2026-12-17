# tg-casino-bot

Telegram-бот-казино на віртуальні гривні (₴, не справжні гроші): @casino_pivnoy_dep_bot.
Додається в групи, у кожного гравця свій баланс. Ігри: блекджек за одним столом на всю групу,
слоти (🎰), рулетка, дуелі на кубиках. Блекджек також має Mini App зі столом.

## Як влаштовано
- `supabase/functions/casino-bot/` — увесь бот: Supabase Edge Function (Deno + grammY), працює через webhook.
  - `bot.ts` — команди й кнопки в чаті; `blackjack.ts`, `roulette.ts`, `duel.ts`, `slots.ts` — логіка ігор.
  - `miniapp.ts` — API для Mini App: `POST …/functions/v1/casino-bot/app`. Гравця визначає підпис Telegram
    (`initData`), групу — підписаний параметр `startapp` (`tablelink.ts`). Ходи йдуть через той самий код,
    що й кнопки в чаті.
- `miniapp/index.html` — сторінка столу (одна HTML-сторінка, без збірки). Хоститься на GitHub Pages.
- `db/` — SQL-міграції. База: Supabase, схема `casino`.
- `src/` — старий Node-прототип, не використовується.

## Живе оновлення столу
Тригер на `casino.bj_tables` шле в Supabase Realtime (публічний канал `casino-bj-<chat_id>`) лише «щось змінилось».
Сторінка після цього сама питає в API безпечний стан столу, тож колода й закрита карта дилера не виходять із сервера.

## Налаштування Mini App
1. GitHub Pages: Settings → Pages → Source: **GitHub Actions** (workflow `.github/workflows/pages.yml` публікує папку `miniapp/`).
2. @BotFather → `/mybots` → бот → Bot Settings → Configure Mini App → Enable Mini App, URL: адреса сторінки з Pages.
3. У `supabase/functions/casino-bot/config.ts` поставити `miniApp.enabled: true` і задеплоїти функцію:
   під кожним столом у групі з'явиться кнопка «🎴 Відкрити стіл».

## Секрети
`CASINO_BOT_TOKEN` задано в Supabase → Edge Functions → Secrets. У репозиторії секретів немає;
ключ `sb_publishable_…` у сторінці публічний за призначенням.
