// Whose money it is. Inside Telegram the garage and the balance live in the casino (API game "dr"); anywhere else this is a
// trial with play money kept on the phone. The page asks the same questions either way.
import { CARS, FINISHES, PAINT_PRICE, PARTS } from "./garage.js";
import { CHAPTERS, isBoss, SPARE, stageById, starsFor } from "./career.js";
import { FULL_RACES, GIFT, LATER } from "./rules.js";

const tg = window.Telegram?.WebApp, FN = window.__casinoApi ?? "https://ojadoyxeahepycpmjuvf.supabase.co/functions/v1/casino-bot", DUE = "drive.due";
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, write = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode or full */ } };
export const REAL = !!tg?.initData, TRIAL = 2; // play money, enough to try every car
export const me = { cash: 0, car: null, cars: {}, racesToday: 0, records: {}, stars: {} };
export const full = () => !REAL || me.racesToday < FULL_RACES, part = () => (full() ? 1 : LATER);
export const paintPrice = (own, color, finish) => (color !== undefined && color !== own.color ? PAINT_PRICE : 0) + (finish !== undefined && finish !== own.finish ? FINISHES[finish][1] : 0);

// ---------- the casino ----------
async function call(action, extra = {}) {
  let r; try { const res = await fetch(`${FN}/app`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ initData: tg.initData, game: "dr", action, ...extra }) }); r = await res.json(); } catch { return { lost: true, alert: "Немає зв'язку з казино" }; }
  if (!r.ok && !r.alert) r.alert = "Казино не відповідає, спробуй ще раз"; if (r.me?.balance !== undefined) me.cash = r.me.balance ?? 0;
  if (r.garage) { me.cars = r.garage.cars; me.car = r.garage.car; me.racesToday = r.garage.racesToday; me.stars = r.garage.stars ?? {}; } if (r.records) me.records = Object.fromEntries(r.records.map((q) => [q.map, q])); return r;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Hands a race in; the casino drives it again in pieces. The tape stays on the phone until there is an answer. */
async function handIn(run, tape) {
  write(DUE, { run, tape, at: Date.now() }); let sent = false, bad = 0;
  for (let k = 0; k < 60; k++) {
    const r = await call("check", sent ? { run } : { run, tape }); if (r.lost || (!r.ok && !r.result)) { if (++bad > 4) return { lost: true }; await wait(500 * bad); continue; }
    bad = 0; sent = true; if (r.more) { await wait(60); continue; } write(DUE, null); return r.result ? { result: r.result } : { alert: r.alert ?? "Заїзд не зараховано" };
  }
  return { lost: true };
}
const casino = {
  /** The garage as the casino knows it; a race that was not handed in last time goes first. */
  async enter() { const due = read(DUE, null); let paid = null; if (due && Date.now() - due.at < 5400_000) paid = (await handIn(due.run, due.tape)).result ?? null; else write(DUE, null); const r = await call("enter"); return { ok: !!r.garage, alert: r.alert, paid }; },
  buy: (car) => call("buy", { car }), fit: (car, key) => call("fit", { car, part: key }), off: (car, slot) => call("off", { car, slot }), paint: (car, color, finish) => call("paint", { car, color, finish }),
  async start(car, map, stage) { const due = read(DUE, null); if (due) await handIn(due.run, due.tape); /* a new race would cancel it */ const r = await call("start", { car, map, stage }); return r.run ? { run: r.run } : { alert: r.alert ?? "Не вийшло почати гонку" }; },
  check: (run, tape) => handIn(run.id, tape),
};

// ---------- the trial ----------
const save = () => write("drive.me", { trial: TRIAL, cash: me.cash, car: me.car, cars: me.cars, stars: me.stars });
const pay = (n) => { if (me.cash < n) return { alert: `Не вистачає ${(n - me.cash).toLocaleString("uk-UA")} ₴` }; me.cash -= n; return null; }, done = () => { save(); return { done: true }; };
const trial = {
  async enter() { const old = read("drive.me", null); if (old) Object.assign(me, { cash: old.cash, car: old.car, cars: old.cars, stars: old.stars ?? {} }); if (old?.trial !== TRIAL) me.cash = 10000000; if (!me.car) me.car = GIFT; save(); return { ok: true }; },
  async buy(id) { const c = CARS.find((q) => q.id === id), no = pay(c.price); if (no) return no; me.cars[id] = { ...factory(c) }; me.car = id; return { ...done(), alert: `${c.name} тепер твоя` }; },
  async fit(car, key) { const own = me.cars[car], p = PARTS.get(key); if (!own.stock.includes(key)) { const no = pay(p.price); if (no) return no; own.stock.push(key); } own.parts[p.slot] = p.id; return done(); },
  async off(car, slot) { delete me.cars[car].parts[slot]; return done(); },
  async paint(car, color, finish) { const own = me.cars[car], no = pay(paintPrice(own, color, finish)); if (no) return no; own.color = color; own.finish = finish; return done(); },
  async start(car, map, stage) { me.car = car; save(); return { run: { seed: (Math.random() * 2 ** 31) | 0, part: 1, stage } }; },
  async check(run, tape, mine) {
    const s = stageById(run.stage), stars = s ? starsFor(s, mine) : 0, had = s ? me.stars[s.id] ?? 0 : 0; let reward = 0, trophy = null;
    if (stars > had) { const { star, boss } = CHAPTERS[s.league]; me.stars[s.id] = stars; reward = (stars - had) * star; if (isBoss(s) && !had) { const c = CARS.find((q) => q.id === boss.car); if (me.cars[c.id]) reward += Math.round(c.price * SPARE); else { const kit = { ...c.kit, ...boss.parts }; me.cars[c.id] = { color: boss.color, finish: 1, parts: kit, stock: Object.entries(kit).map(([k, v]) => `${k}:${v}`) }; trophy = c.id; } } }
    me.cash += mine.total + reward; save(); return { result: { ...mine, stars, reward, trophy } };
  },
};
let look = null; /** The page knows how a car looks when it leaves the shop. */ export const dressedBy = (f) => { look = f; };
const factory = (c) => { const l = look(c.id); return { color: l.color, finish: l.finish, parts: { ...c.kit }, stock: Object.entries(c.kit ?? {}).map(([k, v]) => `${k}:${v}`) }; };
export const bank = REAL ? casino : trial;
