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
  [/^(\w+) average rental price (.+?)\??$/i, (m) => {
    const w = when(m[2]);
    return w && `Середня ціна оренди ${m[1]} ${w}?`;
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
    .replace(/^No release by /i, "не вийде до ");
}
