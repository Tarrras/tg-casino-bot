// 🔮 Прогнози: Ukrainian names for events. Polymarket itself translates only part of its events
// (locale=uk), so the questions that repeat every day or week are translated here by pattern.
// Anything unknown stays as Polymarket wrote it.

const MONTHS: [string, string, string][] = [ // English, "31 грудня", "у грудні"
  ["January", "січня", "у січні"], ["February", "лютого", "у лютому"], ["March", "березня", "у березні"],
  ["April", "квітня", "у квітні"], ["May", "травня", "у травні"], ["June", "червня", "у червні"],
  ["July", "липня", "у липні"], ["August", "серпня", "у серпні"], ["September", "вересня", "у вересні"],
  ["October", "жовтня", "у жовтні"], ["November", "листопада", "у листопаді"], ["December", "грудня", "у грудні"],
];
const M = MONTHS.map((m) => m[0]).join("|");
const month = (en: string) => MONTHS.find((m) => m[0].toLowerCase() === en.toLowerCase())!;

/** "December 31", "December 31, 2026" → "31 грудня", "31 грудня 2026" */
const day = (s: string) =>
  s.replace(new RegExp(`\\b(${M}) (\\d{1,2})(?:, (\\d{4}))?\\b`, "gi"), (_, m, d, y) => `${d} ${month(m)[1]}${y ? ` ${y}` : ""}`);

/** "in December", "on December 31", "December 28-January 3", "before 2027", "in 2026" */
function when(s: string): string | null {
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^in (${M})(?: (\\d{4}))?$`, "i").exec(s))) return month(m[1])[2] + (m[2] ? ` ${m[2]}` : "");
  if ((m = /^in (\d{4})$/i.exec(s))) return `у ${m[1]} році`;
  if ((m = /^(?:before|by) (\d{4})$/i.exec(s))) return `до ${m[1]} року`;
  if (new RegExp(`^on (${M}) \\d{1,2}(, \\d{4})?$`, "i").test(s)) return day(s.slice(3));
  if ((m = new RegExp(`^((?:${M}) \\d{1,2}) ?[-–] ?((?:${M}) )?(\\d{1,2})(?:, (\\d{4}))?$`, "i").exec(s))) {
    const from = m[1], to = `${m[2] ?? from.split(" ")[0] + " "}${m[3]}`;
    return `${day(from)} – ${day(to)}`;
  }
  return null;
}

// nominative, genitive
const COINS: Record<string, [string, string]> = {
  bitcoin: ["біткоїн", "біткоїна"], ethereum: ["ефір", "ефіру"], solana: ["Solana", "Solana"], xrp: ["XRP", "XRP"],
  dogecoin: ["Dogecoin", "Dogecoin"], bnb: ["BNB", "BNB"], hyperliquid: ["Hyperliquid", "Hyperliquid"],
};
const COIN = Object.keys(COINS).join("|");

const CITIES: Record<string, string> = {
  warsaw: "у Варшаві", london: "у Лондоні", paris: "у Парижі", madrid: "у Мадриді", istanbul: "у Стамбулі", nyc: "у Нью-Йорку",
};

const RULES: [RegExp, (m: RegExpExecArray) => string | null][] = [
  [new RegExp(`^What price will (${COIN}) hit (.+?)\\??$`, "i"), (m) => {
    const w = when(m[2]);
    return w && `До якої ціни дійде ${COINS[m[1].toLowerCase()][0]} ${w}?`;
  }],
  [new RegExp(`^(${COIN}) above ___ (.+?)\\??$`, "i"), (m) => {
    const w = when(m[2]);
    return w && `Вище якої ціни буде ${COINS[m[1].toLowerCase()][0]} ${w}?`;
  }],
  [new RegExp(`^(${COIN}) price (on .+?)\\??$`, "i"), (m) => {
    const w = when(m[2]);
    return w && `Яка ціна ${COINS[m[1].toLowerCase()][1]} буде ${w}?`;
  }],
  [new RegExp(`^When will (${COIN}) hit (\\S+?)\\??$`, "i"), (m) => `Коли ${COINS[m[1].toLowerCase()][0]} сягне ${m[2]}?`],
  [/^Elon Musk # (?:of )?tweets (.+?)\??$/i, (m) => {
    const w = when(m[1]);
    return w && `Скільки твітів напише Ілон Маск: ${w}?`;
  }],
  [/^Donald Trump # Truth Social posts (.+?)\??$/i, (m) => {
    const w = when(m[1]);
    return w && `Скільки постів у Truth Social напише Трамп: ${w}?`;
  }],
  [/^What will (.+?) say (?:during|at|in|on) (?:his |her |their |the )?(.+?)\??$/i, (m) => `Що скаже ${m[1]}? (${day(m[2])})`],
  [/^What will (.+?) say\??$/i, (m) => `Що скаже ${m[1]}?`],
  [/^Will Elon Musk tweet "(.+?)" by ___\??$/i, (m) => `Коли Ілон Маск напише в твіті «${m[1]}»?`],
  [/^# of views of next MrBeast video on (week|day) 1\??$/i, (m) => `Скільки переглядів збере нове відео MrBeast за перший ${m[1] === "day" ? "день" : "тиждень"}?`],
  [/^"(.+)" total domestic gross by (.+?)\??$/i, (m) => `«${m[1]}»: скільки фільм збере у США до ${day(m[2])}?`],
  [/^#(\d) Spotify song( in the US)? this week\?.*$/i, (m) => `Яка пісня буде №${m[1]} у Spotify${m[2] ? " у США" : ""} цього тижня?`],
  [/^Billboard Hot 100 #(\d+) Song Week of (.+?)\??$/i, (m) => `Billboard Hot 100: яка пісня буде №${m[1]} (тиждень ${day(m[2])})?`],
  [new RegExp(`^(?:Top|#(\\d)) Spotify Artist in (${M})\\??$`, "i"), (m) => `Хто буде артистом №${m[1] ?? 1} у Spotify ${month(m[2])[2]}?`],
  [/^Which artists will release (?:a )?new (song|album)s? in (\d{4})\??$/i, (m) => `Хто випустить ${m[1] === "song" ? "нову пісню" : "новий альбом"} у ${m[2]} році?`],
  [/^Next (.+?) (?:model )?released (?:on|by)\W*$/i, (m) => `Коли вийде наступна модель ${m[1].replace(/ model\b/i, "")}?`],
  [new RegExp(`^Highest temperature in (.+?) on ((?:${M}) \\d{1,2})\\??$`, "i"), (m) => {
    const city = CITIES[m[1].toLowerCase()];
    return city ? `Яка буде найвища температура ${city} ${day(m[2])}?` : null;
  }],
  [new RegExp(`^Fed decision in (${M})\\??$`, "i"), (m) => `Що вирішить ФРС ${month(m[1])[2]}?`],
  [/^"(.+)" (\d+)(?:st|nd|rd|th) Weekend Box Office\??$/i, (m) => `«${m[1]}»: касові збори за ${m[2]}-й вікенд?`],
  [/^"(.+)" Opening Weekend Box Office\??$/i, (m) => `«${m[1]}»: касові збори за перший вікенд?`],
];

const hasUk = (s: string) => /[а-яіїєґ]/i.test(s);

export function titleUk(title: string): string | null {
  if (hasUk(title)) return title;
  const t = title.trim();
  for (const [re, fn] of RULES) {
    const m = re.exec(t);
    const out = m && fn(m);
    if (out) return out;
  }
  return null;
}

/** Short answers: dates and "above / below" are the ones that repeat. */
export function labelUk(label: string): string {
  if (hasUk(label)) return label;
  const range = when(label);
  return (range ?? day(label))
    .replace(/^by /i, "до ").replace(/^(?:above|over) /i, "понад ").replace(/^(?:below|under) /i, "менше ")
    .replace(/^No release by /i, "не вийде до ")
    .replace(/ or (?:higher|above|more)$/i, " або більше").replace(/ or (?:below|lower|less)$/i, " або менше")
    .replace(/^(\d+°F) to (\d+°F)$/, "$1 – $2");
}

const KYIV = new Intl.DateTimeFormat("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kiev" });
const ROUND_COINS: Record<string, string> = { btc: "Біткоїн", eth: "Ефір", sol: "Solana", doge: "Dogecoin" };

/** "Біткоїн за 5 хв: вгору чи вниз? (18:50–18:55)", in Kyiv time */
export function roundTitle(coin: string, secs: number, from: number, to: number): string | null {
  const name = ROUND_COINS[coin];
  return name ? `${name} за ${secs < 3600 ? `${secs / 60} хв` : "годину"}: вгору чи вниз? (${KYIV.format(from)}–${KYIV.format(to)})` : null;
}

/** "Fulham FC" → "Fulham", "Draw (…)" → "Нічия" */
export const teamName = (s: string) => (/^Draw\b/.test(s) ? "Нічия" : s.replace(/^(?:AFC|FC) | (?:A?FC|CF|SC)$/g, "").trim());

const LEAGUES: [RegExp, string][] = [
  [/^setka/, "🏓 Сетка Кап"], [/^nba|^euroleague|^wnba/, "🏀"], [/^nhl|^khl/, "🏒"], [/^nfl/, "🏈"], [/^mlb/, "⚾"], [/^ufc|^box|^mma/, "🥊"],
  [/^(atp|wta|tennis)/, "🎾"], [/^cs2/, "🎮 CS2"], [/^dota/, "🎮 Dota 2"], [/^lol/, "🎮 LoL"], [/^val/, "🎮 Valorant"],
];
/** "Counter-Strike: A vs B (BO3) - Cup" → "🎮 CS2: A – B" */
export function matchTitle(title: string, slug: string, football = false): string {
  const league = LEAGUES.find(([re]) => re.test(slug))?.[1] ?? (football ? "⚽" : "🏆");
  const bare = /^🎮/u.test(league) ? title.replace(/^[^:]+: /, "").replace(/ \(BO\d\).*$/i, "") : title;
  const names = bare.split(/ vs\.? /i).map(teamName).join(" – ");
  return `${league}${league.includes(" ") ? ":" : ""} ${names}`;
}
