// Who races, and what a race pays. Shared by the page and the server, so both see the same race.
import { rng } from "./dmath.js";
import { CARS, FINISHES, PAINTS, specOf, STYLING } from "./garage.js";

export const FIELD = 8, PRIZES = [6000, 4000, 2500, 1500, 1000, 700, 400, 200], SMASH_PAY = 6, SMASH_MAX = 2500;
const NAMES = ["Вітьок", "Баба Галя", "Степан Гальмо", "Люська", "Кум", "Бодя Занос", "Дід Панас", "Зять", "Оксана Турбо", "Коля Кювет", "Тесть", "Рома Бампер", "Свєта Ручник", "Участковий", "Жора Шрам", "Назар Нітро"];
/** Seven rivals about as strong as the player. */
export function lineup(seed, spec) {
  const R = rng(seed), names = [...NAMES], out = [];
  for (let i = 1; i < FIELD; i++) {
    const car = CARS[R.int(CARS.length)], parts = { ...car.kit }; for (const g of STYLING) if (R() < (g.slot === "rims" ? 0.8 : 0.28)) parts[g.slot] = R.pick(g.parts).id; const s = specOf(car, parts), k = R.range(0.86, 1.04);
    // Any car can be a match for any other: its engine and tyres are brought near the player's.
    s.torque = ((spec.torque * spec.redline) / spec.mass) * s.mass / s.redline * k; s.grip = spec.grip * R.range(0.95, 1.02); s.drag = spec.drag; s.down = spec.down; s.final = spec.final * (s.radius / spec.radius) * (s.redline / spec.redline); s.gears = spec.gears; s.brake = (spec.brake / spec.mass) * s.mass;
    out.push({ name: names.splice(R.int(names.length), 1)[0], car: car.id, parts, color: R.pick(PAINTS), finish: R.int(FINISHES.length - 1) % 3, spec: s, ai: { skill: 0.8 + 0.17 * R(), wild: R.range(0.15, 0.95) } });
  } return out;
}
export function payFor(place, smash) { const bonus = Math.min(SMASH_MAX, Math.round(smash) * SMASH_PAY); return { prize: PRIZES[place - 1] ?? 0, bonus, total: (PRIZES[place - 1] ?? 0) + bonus }; }
