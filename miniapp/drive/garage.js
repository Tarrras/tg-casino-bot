// Cars and what their numbers mean for the physics.
// len, wide, tall, base (between axles), track in metres; power as torque (Nm) at the peak and the redline; awd: share of the front axle.
export const CARS = [
  { id: "kopiyka", price: 15000, note: "Дідова, з дачі", name: "Копійчина 1300", mass: 990, torque: 132, redline: 6400, awd: 0, grip: 1.02, len: 4.07, wide: 1.64, tall: 1.42, base: 2.42, track: 1.38, radius: 0.29,
    shape: { over: 0.66, clear: 0.2, top: [[0, 0.575], [0.3, 0.635], [0.62, 0.665], [0.8, 0.655], [1, 0.615]], cab: [0.305, 0.45, 0.665, 0.8], roofW: 0.76, soft: 0.055, nose: 0.05, tail: 0.05, plan: 0.06, taper: 0.03, lamps: "round", rear: "rect", tailW: 0.3, bumper: "chrome", chrome: 1, lampY: 0.78, crown: 0.035, back: 1.05 } },
  { id: "balka", price: 60000, note: "Заднім ходом не їздить, тільки боком", name: "Балка E30", mass: 1200, torque: 240, redline: 7000, awd: 0, grip: 1.12, len: 4.32, wide: 1.68, tall: 1.36, base: 2.57, track: 1.43, radius: 0.3,
    shape: { over: 0.76, clear: 0.17, top: [[0, 0.55], [0.32, 0.655], [0.62, 0.685], [0.84, 0.69], [1, 0.655]], cab: [0.32, 0.47, 0.68, 0.835], roofW: 0.74, soft: 0.06, nose: 0.06, tail: 0.06, plan: 0.1, lamps: "quad", grille: "kidney", rear: "rect", doors: 2, bumper: "black", lampY: 0.8, lampR: 0.075, back: 1.1 } },
  { id: "samurai", price: 240000, note: "Вулична легенда з правим рулем", name: "Самурай R", mass: 1420, torque: 420, redline: 7600, awd: 0.35, grip: 1.25, len: 4.55, wide: 1.82, tall: 1.33, base: 2.66, track: 1.52, radius: 0.33,
    shape: { over: 0.88, clear: 0.13, top: [[0, 0.5], [0.3, 0.67, 1.6], [0.62, 0.71], [0.86, 0.735], [1, 0.7]], cab: [0.31, 0.485, 0.66, 0.85], roofW: 0.7, soft: 0.1, nose: 0.1, tail: 0.06, plan: 0.16, flare: 0.05, lamps: "slim", lampY: 0.8, grille: "none", rear: "round", doors: 2, pipes: 1, back: 1.15 } },
  { id: "mustang", price: 180000, note: "Повороти не її сильна сторона", name: "Кобила GT", mass: 1560, torque: 540, redline: 6300, awd: 0, grip: 1.14, len: 4.72, wide: 1.88, tall: 1.34, base: 2.74, track: 1.56, radius: 0.34,
    shape: { over: 0.86, clear: 0.15, top: [[0, 0.59], [0.36, 0.715], [0.66, 0.74], [0.86, 0.76], [1, 0.72]], cab: [0.37, 0.525, 0.63, 0.89], roofW: 0.7, soft: 0.09, nose: 0.07, tail: 0.05, plan: 0.1, flare: 0.05, lamps: "round", grille: "wide", grilleW: 1.05, grilleH: 0.17, rear: "tall", doors: 2, pipes: 2, lampY: 0.76, back: 1.25, lampR: 0.095 } },
  { id: "bugai", price: 210000, note: "Паркується по діагоналі", name: "Бугай 4x4", mass: 2250, torque: 560, redline: 5400, awd: 0.5, grip: 1.05, len: 4.65, wide: 1.95, tall: 1.92, base: 2.85, track: 1.62, radius: 0.4,
    shape: { over: 0.72, clear: 0.34, top: [[0, 0.56], [0.27, 0.6], [0.6, 0.605], [1, 0.6]], cab: [0.28, 0.35, 0.93, 0.985], roofW: 0.86, soft: 0.04, nose: 0.03, tail: 0.02, plan: 0.04, taper: 0, flare: 0.05, lamps: "round", grille: "wide", grilleW: 0.95, grilleH: 0.24, rear: "rect", tailW: 0.16, tailH: 0.2, tailY: 0.6, bumper: "black", lampY: 0.8, lampR: 0.105, crown: 0.02, drop: 0.0, back: 1, plateY: 0.62 } },
  { id: "strila", price: 950000, note: "Дві ями, і ти пішохід", name: "Стріла V12", mass: 1420, torque: 690, redline: 8600, awd: 0.3, grip: 1.42, len: 4.62, wide: 2.0, tall: 1.13, base: 2.68, track: 1.66, radius: 0.345,
    shape: { over: 1.0, clear: 0.11, top: [[0, 0.45], [0.22, 0.68, 1.4], [0.5, 0.735], [0.8, 0.86], [1, 0.8]], cab: [0.215, 0.46, 0.58, 0.9], roofW: 0.6, soft: 0.12, nose: 0.12, tail: 0.05, plan: 0.24, flare: 0.05, lamps: "slim", lampY: 0.9, grille: "none", rear: "bar", doors: 2, pipes: 2, back: 1.1, tailY: 0.8, noHood: 0 } },
];
const BASE = { cgBack: 0.48, sag: 0.085, travel: 0.13, damp: 0.42, roll: 0.35, final: 3.9, gears: [3.4, 2.1, 1.45, 1.1, 0.88], shift: 0.22, lock: 60, help: 0.55, quick: 2.6, rear: 1.03, dirt: 0, tc: 1, esp: 2.2, drag: 0.42, down: 0.25, trip: 0.45, tough: 1, nitroF: 4200, nitroTime: 4.5, nitroGain: 1 };

// ---------- parts ----------
// fx: what a part does to the numbers of the car: x… multiplies, + adds.
const tier = (slot, names, prices, fx) => names.map((name, i) => ({ id: slot + (i + 1), slot, name, price: prices[i], fx: fx(i + 1) }));
const P4 = (a) => [a, a * 2.6, a * 6.5, a * 16];
export const TUNING = [
  { slot: "engine", title: "Двигун", parts: tier("engine", ["Капремонт у гаражі", "Коване залізо", "Гоночний блок", "Мотор із трактора «Захід»"], P4(6000), (n) => ({ torque: 1 + n * 0.09, mass: 1 + (n > 3 ? 0.03 : 0) })) },
  { slot: "intake", title: "Впуск", parts: tier("intake", ["Нульовик", "Холодний впуск", "Широкий колектор", "Дроселі на кожен циліндр"], P4(2500), (n) => ({ torque: 1 + n * 0.03 })) },
  { slot: "exhaust", title: "Вихлоп", parts: tier("exhaust", ["Пряма труба", "Павук 4-2-1", "Титановий вихлоп", "Труба, що будить село"], P4(2500), (n) => ({ torque: 1 + n * 0.03, mass: 1 - n * 0.003 })) },
  { slot: "ecu", title: "Прошивка", parts: tier("ecu", ["Чип із базару", "Стейдж 1", "Стейдж 2", "Стейдж «Господи поможи»"], P4(3000), (n) => ({ torque: 1 + n * 0.025, redline: 1 + n * 0.015 })) },
  { slot: "turbo", title: "Наддув", parts: tier("turbo", ["Равлик від дизеля", "Турбіна", "Подвійна турбіна", "Компресор завбільшки з відро"], P4(9000), (n) => ({ torque: 1 + n * 0.08 })) },
  { slot: "gearbox", title: "Коробка", parts: tier("gearbox", ["Коротка куліса", "Спортивна коробка", "Кулачкова", "Секвентальна"], P4(4500), (n) => ({ shift: 1 - n * 0.17, final: 1 + n * 0.012 })) },
  { slot: "diff", title: "Диференціал", parts: tier("diff", ["Підтягнутий", "Самоблок", "Гоночний самоблок", "Заварений наглухо"], P4(3500), (n) => ({ lock: 1 + n * 0.9, rear: 1 + n * 0.006 })) },
  { slot: "tyres", title: "Гума", parts: tier("tyres", ["Нова, а не лиса", "Спортивна", "Напівслік", "Слік"], P4(4000), (n) => ({ grip: 1 + n * 0.045 })) },
  { slot: "mud", title: "Позашляхова підготовка", parts: tier("mud", ["Зубаста гума", "Захист картера", "Ралійні амортизатори", "Гусеничний характер"], P4(3000), (n) => ({ "+dirt": n * 0.05, travel: 1 + n * 0.08 })) },
  { slot: "springs", title: "Підвіска", parts: tier("springs", ["Обрізані пружини", "Спортивна", "Койловери", "Гоночна"], P4(3500), (n) => ({ sag: 1 - n * 0.07, damp: 1 + n * 0.1, roll: 1 + n * 0.18, grip: 1 + n * 0.012 })) },
  { slot: "brakes", title: "Гальма", parts: tier("brakes", ["Нові колодки", "Перфоровані диски", "Шестипоршневі", "Карбон-кераміка"], P4(2500), (n) => ({ brake: 1 + n * 0.12 })) },
  { slot: "light", title: "Полегшення", parts: tier("light", ["Викинути запаску", "Викинути сидіння", "Карбонові панелі", "Викинути совість"], P4(4500), (n) => ({ mass: 1 - n * 0.035 })) },
  { slot: "cage", title: "Міцність", parts: tier("cage", ["Розпірка", "Каркас", "Броньовані двері", "Рейки замість порогів"], P4(3000), (n) => ({ tough: 1 + n * 0.22, mass: 1 + n * 0.014 })) },
  { slot: "nitro", title: "Нітро", parts: tier("nitro", ["Балон із газовоза", "Подвійний балон", "Мокре нітро", "Коктейль «Півний»"], P4(5000), (n) => ({ nitroF: 1 + n * 0.16, nitroTime: 1 + n * 0.12, nitroGain: 1 + n * 0.08 })) },
  { slot: "rack", title: "Кермо", parts: tier("rack", ["Без люфту", "Гостра рейка", "Гоночна рейка", "Кермо від літака"], P4(2000), (n) => ({ quick: 1 + n * 0.12, esp: 1 + n * 0.06 })) },
];
const ext = (slot, list) => list.map(([id, name, price, fx = {}]) => ({ id, slot, name, price, fx }));
export const STYLING = [
  { slot: "spoiler", title: "Спойлер", parts: ext("spoiler", [["lip", "Губка", 1500], ["duck", "Качиний хвіст", 3000], ["street", "Вуличний", 5000, { "+down": 0.08 }], ["wing", "Антикрило", 12000, { "+down": 0.25, "+drag": 0.02 }], ["gt", "Антикрило GT", 25000, { "+down": 0.45, "+drag": 0.04 }], ["double", "Двоповерхове", 32000, { "+down": 0.55, "+drag": 0.06 }], ["hoop", "Обруч", 14000, { "+down": 0.15 }], ["bench", "Лавка з-під під'їзду", 9000, { "+down": 0.2, "+drag": 0.05 }], ["rooster", "Хвіст півня", 18000, { "+down": 0.1 }]]) },
  { slot: "front", title: "Передній бампер", parts: ext("front", [["split", "Спліттер", 4000, { "+down": 0.1 }], ["track", "Трековий", 11000, { "+down": 0.2 }], ["jaw", "Щелепа", 9000], ["bull", "Кенгурятник", 8000, { tough: 1.12, mass: 1.012 }], ["pipe", "Труба замість бампера", 5000, { tough: 1.06 }], ["plow", "Ніж бульдозера", 26000, { tough: 1.3, mass: 1.05 }], ["spikes", "Шипи", 15000, { tough: 1.08 }]]) },
  { slot: "rear", title: "Задній бампер", parts: ext("rear", [["diff", "Дифузор", 5000, { "+down": 0.08 }], ["race", "Гоночний дифузор", 14000, { "+down": 0.2 }], ["tube", "Голі труби", 6000, { mass: 0.99 }], ["cans", "Бляшанки «Щойно одружені»", 3000], ["spare", "Запаска ззаду", 4000, { tough: 1.05 }]]) },
  { slot: "skirt", title: "Пороги", parts: ext("skirt", [["slim", "Тонкі", 2500], ["blade", "Леза", 6000, { "+down": 0.05 }], ["box", "Коробчасті", 7000], ["step", "Підніжки", 4500, { tough: 1.05 }]]) },
  { slot: "hood", title: "Капот", parts: ext("hood", [["scoop", "Ніздря", 4000], ["twin", "Дві ніздрі", 6000], ["vents", "Жабри", 7000], ["carbon", "Карбоновий", 15000, { mass: 0.985 }], ["blower", "Компресор назовні", 38000, { torque: 1.05 }], ["stacks", "Дудки з капота", 24000, { torque: 1.03 }], ["horns", "Роги", 11000]]) },
  { slot: "roof", title: "Дах", parts: ext("roof", [["rack", "Багажник", 2500], ["lights", "Люстра", 9000], ["scoop", "Повітрозабірник", 7000], ["taxi", "Шашечки таксі", 3500], ["sofa", "Диван на даху", 16000, { mass: 1.015 }], ["cock", "Золотий півень", 60000], ["siren", "Мигалка", 20000], ["cage", "Зовнішній каркас", 13000, { tough: 1.12 }]]) },
  { slot: "flares", title: "Розширення арок", parts: ext("flares", [["bolt", "На болтах", 9000, { grip: 1.012 }], ["wide", "Широкі", 18000, { grip: 1.02 }], ["dakar", "Ралійні", 12000]]) },
  { slot: "pipes", title: "Труби", parts: ext("pipes", [["twin", "Подвійна", 2500], ["quad", "Чотири стволи", 8000], ["side", "Убік", 9000], ["truck", "Вертикальні, як у фури", 12000], ["bazooka", "Базука", 7000]]) },
  { slot: "rims", title: "Диски", parts: ext("rims", [["five", "П'ять променів", 4000], ["six", "Шість променів", 5000], ["ten", "Десять променів", 7000], ["twin5", "Подвійні", 9000], ["mesh", "Сітка", 11000], ["deep", "Глибока полиця", 14000], ["gold", "Золоті", 20000], ["black", "Чорні", 8000], ["turbine", "Турбіна", 12000], ["bronze", "Бронзові ралійні", 13000], ["chrome", "Хромовані", 16000], ["red", "Червоні", 9000]]) },
  { slot: "tint", title: "Скло", parts: ext("tint", [["dark", "Тонування", 2000], ["black", "У нуль", 3000], ["blue", "Синє", 5000], ["gold", "Золоте", 9000], ["red", "Криваве", 5000]]) },
  { slot: "neon", title: "Неон", parts: ext("neon", [["blue", "Синій", 6000], ["purple", "Фіолетовий", 6000], ["green", "Кислотний", 6000], ["red", "Червоний", 6000], ["gold", "Золотий", 9000], ["ice", "Крижаний", 7000]]) },
];
export const PARTS = new Map([...TUNING, ...STYLING].flatMap((g) => g.parts.map((p) => [`${p.slot}:${p.id}`, p])));
export const PAINTS = [0xf2f0ea, 0x15161a, 0x7d8288, 0xb3121d, 0xe2552a, 0xf0a30a, 0xf3d21b, 0x7fc41c, 0x1d7a3a, 0x0f8f8a, 0x2d7fd6, 0x1b2f86, 0x5a2b91, 0xd8499b, 0x6b4026, 0xc9b98a];
export const FINISHES = [["Глянець", 0], ["Металік", 4000], ["Мат", 7000], ["Хром", 35000], ["Перламутр", 28000]];

/** The numbers the physics needs, for a car with its parts: { slot: part id } */
export function specOf(car, parts = {}) {
  const s = { ...BASE, brake: car.mass * 12.5, ...car }; s.sag *= Math.max(1, s.tall / 1.5); s.travel *= Math.max(1, s.tall / 1.5); // tall cars have softer, longer springs
  for (const [slot, id] of Object.entries(parts)) { const p = PARTS.get(`${slot}:${id}`); if (p) for (const [k, v] of Object.entries(p.fx)) if (k[0] === "+") s[k.slice(1)] += v; else s[k] *= v; }
  s.torque *= 1.5; s.grip *= 1.25; s.brake *= 1.25; // everything is a bit stronger than in life: a phone race has to be quick
  s.ride = s.radius + (s.tall - s.radius) * 0.24; s.mid = s.base * s.cgBack + (car.shape?.over ?? 0.75) - s.len / 2; const f = s.base * s.cgBack, r = f - s.base, x = s.track / 2; s.spots = [[x, f], [-x, f], [x, r], [-x, r]]; return s;
}
/** Four bars for the shop, 0..100. */
export function ratings(s) { const pw = (s.torque * s.redline) / s.mass, c = (v) => Math.max(4, Math.min(100, Math.round(v))); return { speed: c((Math.cbrt((s.torque / 1.5 * s.redline * 0.0001047 * 850) / s.drag) - 38) * 1.75), accel: c((pw / 1.5 - 550) / 32), grip: c((s.grip / 1.25 - 0.9) * 120 + s.down * 12), tough: c((s.tough * s.mass - 800) / 24) }; }
