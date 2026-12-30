// Who races, and what a race pays. Shared by the page and the server, so both see the same race.
import { rng } from "./dmath.js";
import { CARS, FINISHES, PAINTS, specOf, STYLING } from "./garage.js";

export const FIELD = 8, PRIZES = [4000, 2500, 1600, 1000, 700, 500, 300, 200], SMASH_PAY = 4, SMASH_MAX = 1000;
/** The better the car with its parts, the higher its class and the bigger the prizes. from: see score. */
export const CLASSES = [{ name: "D", from: 0, x: 1 }, { name: "C", from: 2.2, x: 1.3 }, { name: "B", from: 3, x: 1.7 }, { name: "A", from: 4.2, x: 2.3 }, { name: "S", from: 6, x: 3 }];
/** The first races of a day pay in full, the later ones a part, so that nobody drives the casino empty. */
export const FULL_RACES = 10, LATER = 0.2;
/** The car everybody starts with. */
export const GIFT = "gorban";
const score = (s) => Math.sqrt((s.torque * s.redline) / s.mass / 1000) * s.grip;
export const classOf = (spec) => { const v = score(spec); let k = 0; CLASSES.forEach((c, i) => { if (v >= c.from) k = i; }); return CLASSES[k]; };
const NAMES = ["Вітьок", "Баба Галя", "Степан Гальмо", "Люська", "Кум", "Бодя Занос", "Дід Панас", "Зять", "Оксана Турбо", "Коля Кювет", "Тесть", "Рома Бампер", "Свєта Ручник", "Участковий", "Жора Шрам", "Назар Нітро"];
/** Seven rivals for a car. They keep up with half of its tuning, so the other half is an advantage. */
export function lineup(seed, own, car0) {
  const base = specOf(car0), mid = (k) => Math.sqrt(base[k] * own[k]), spec = { ...base, torque: mid("torque"), redline: mid("redline"), mass: mid("mass"), grip: mid("grip"), brake: mid("brake"), down: mid("down"), drag: mid("drag"), final: mid("final") };
  const R = rng(seed), names = [...NAMES], out = [];
  for (let i = 1; i < FIELD; i++) {
    const car = CARS[R.int(CARS.length)], parts = { ...car.kit }; for (const g of STYLING) if (R() < (g.slot === "rims" ? 0.8 : 0.28)) parts[g.slot] = R.pick(g.parts).id; const s = specOf(car, parts), k = R.range(0.86, 1.04);
    // Any car can be a match for any other: its engine and tyres are brought near the player's.
    s.torque = ((spec.torque * spec.redline) / spec.mass) * s.mass / s.redline * k; s.grip = spec.grip * R.range(0.95, 1.02); s.drag = spec.drag; s.down = spec.down; s.final = spec.final * (s.radius / spec.radius) * (s.redline / spec.redline); s.gears = spec.gears; s.brake = (spec.brake / spec.mass) * s.mass;
    out.push({ name: names.splice(R.int(names.length), 1)[0], car: car.id, parts, color: R.pick(PAINTS), finish: R.int(FINISHES.length - 1) % 3, spec: s, ai: { skill: 0.8 + 0.17 * R(), wild: R.range(0.15, 0.95) } });
  } return out;
}
/** part: 1 for a race that pays in full. */
export function payFor(place, smash, spec, part = 1) { const prize = Math.round(((PRIZES[place - 1] ?? 0) * classOf(spec).x * part) / 10) * 10, bonus = place ? Math.round(Math.min(SMASH_MAX, Math.round(smash) * SMASH_PAY) * part) : 0; return { prize, bonus, total: prize + bonus }; }
