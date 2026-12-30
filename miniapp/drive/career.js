// The career: five leagues, four races and a boss in each, three stars a race. Shared by the page and the server.
// Unlike in a free race the rivals do not grow with the player's car: they are nearly (pace) as fast as the league's own car.

/** A goal: what is counted and how much of it gives one, two and three stars. */
const S = (id, map, kind, goal, more) => ({ id, map, kind, goal, laps: 2, ...more });
export const CHAPTERS = [
  { id: "hutir", name: "Хутірська ліга", cls: "D", pace: 0.8, star: 1000, ref: ["kopiyka", {}], text: "Приз сезону: повага діда Панаса і мішок картоплі. Їздимо на тому, що заводиться.",
    boss: { name: "Голова Степанович", car: "balka", color: 0x111418, parts: { spoiler: "duck" }, before: "Я цю дорогу сам не ремонтував двадцять років. Кожну яму знаю особисто.", after: "Забирай Балку. Тільки печатку з бардачка віддай." },
    stages: [S("h1", "hutir", "place", [5, 3, 1]), S("h2", "osin", "smash", [15, 28, 45]), S("h3", "karpaty", "place", [5, 3, 1]), S("h4", "zvalyshche", "fly", [12, 24, 36]), S("h5", "zamok", "boss", [8, 3, 1])] },
  { id: "rajon", name: "Районні розбірки", cls: "C", pace: 0.86, star: 2500, ref: ["kaban", {}], text: "Місто не спить, бо ми під вікнами. Штрафи не платимо, бампери не збираємо.",
    boss: { name: "Сержант Штраф", car: "patrulnyi", color: 0xf2f2f2, parts: { roof: "siren", front: "bull" }, before: "Порушуємо? Ну то порушуємо разом. Документи на капот, капот на старт.", after: "Програв службове авто. Напишу в рапорті, що вкрали." },
    stages: [S("r1", "rajon", "place", [5, 3, 1]), S("r2", "port", "time", [140, 122, 110], { laps: 1 }), S("r3", "odesa", "smash", [25, 45, 70]), S("r4", "misto", "care", [46, 65, 85], { within: 290 }), S("r5", "avtodrom", "boss", [8, 3, 1])] },
  { id: "tour", name: "Світове турне", cls: "B", pace: 0.9, star: 5000, ref: ["rotor", {}], text: "Візи не питали, страховку теж. Чотири країни, один багажник і Токіо наприкінці.",
    boss: { name: "Такеші Бокаруш", car: "rotor", color: 0xf08a1c, parts: { spoiler: "gt" }, before: "У нас боком їздять ввічливо. Спочатку вклонись, потім програй.", after: "Мій ротор тепер твій. Масло доливай щогодини й кланяйся." },
    stages: [S("t1", "sakura", "place", [5, 3, 1]), S("t2", "dykyi", "smash", [25, 45, 65]), S("t3", "kanion", "fly", [8, 18, 30]), S("t4", "tropiky", "time", [112, 98, 88], { laps: 1 }), S("t5", "tokio", "boss", [8, 3, 1])] },
  { id: "snow", name: "Зимовий шик", cls: "A", pace: 0.91, star: 10000, ref: ["kut", {}], text: "Дорогі курорти, дешева гума. Хто гальмує, той платить за глінтвейн.",
    boss: { name: "Олігарх Мерзляк", car: "strila", color: 0xb3121d, parts: { rims: "ten" }, before: "Оці всі літаки мої. Оця пустеля теж. Перше місце, до речі, також куплене.", after: "Бери Стрілу, у мене ще шість. Ні, вже п'ять." },
    stages: [S("s1", "zyma", "place", [5, 3, 1]), S("s2", "kurort", "care", [40, 60, 80], { within: 260 }), S("s3", "rizdvo", "smash", [25, 42, 62]), S("s4", "alpy", "time", [118, 108, 98], { laps: 1 }), S("s5", "letovyshche", "boss", [8, 3, 1])] },
  { id: "top", name: "Вища ліга", cls: "S", pace: 0.93, star: 20000, ref: ["kut", { engine: "engine3", tyres: "tyres3", turbo: "turbo2", brakes: "brakes3", light: "light2" }], text: "Далі тільки космос. Буквально: фінал на Місяці, повернення не гарантоване.",
    boss: { name: "Космонавт Сало", car: "soroka", color: 0xf0f0f0, parts: { spoiler: "hoop" }, before: "База Сало-1, прийом. Бачу на трасі ще одного самогубця. Відлік пішов.", after: "Х'юстоне, у мене забрали Сороку. Пришліть маршрутку." },
    stages: [S("v1", "park", "place", [5, 3, 1]), S("v2", "hellouin", "smash", [35, 60, 85]), S("v3", "misto", "time", [112, 102, 93], { laps: 1 }), S("v4", "karpaty", "care", [40, 60, 80], { within: 250 }), S("v5", "misiac", "boss", [8, 3, 1])] },
];
export const BOSS_NEEDS = 7; // stars in the four races before it
/** What a boss's car is worth to somebody who already has one. */
export const SPARE = 0.2;
const all = new Map(CHAPTERS.flatMap((c, n) => c.stages.map((s) => [s.id, Object.assign(s, { league: n })])));
export const stageById = (id) => (typeof id === "string" ? all.get(id) ?? null : null);
export const isBoss = (s) => s.kind === "boss";
/** stars: { stage id: 0..3 } of the player. */
export const starsIn = (chapter, stars) => chapter.stages.reduce((n, s) => n + (stars[s.id] ?? 0), 0);
export const leagueOpen = (n, stars) => n === 0 || (stars[CHAPTERS[n - 1].stages.at(-1).id] ?? 0) > 0;
export const stageOpen = (s, stars) => leagueOpen(s.league, stars) && (!isBoss(s) || starsIn(CHAPTERS[s.league], stars) - (stars[s.id] ?? 0) >= BOSS_NEEDS);
/** What to drive next: the first open race without a star, then the first without all three; in one league if it is named. */
export function nextStage(stars, league = null) { const l = (league === null ? CHAPTERS : [CHAPTERS[league]]).flatMap((c) => c.stages).filter((s) => stageOpen(s, stars)); return l.find((s) => !stars[s.id]) ?? l.find((s) => stars[s.id] < 3) ?? l[0] ?? null; }
/** The stars for a race. out: { place, time (ticks), broke, fly (seconds), health, boss (whether the boss was behind) } */
export function starsFor(s, out) {
  if (!out.place) return 0; const n = (ok) => s.goal.filter(ok).length;
  if (s.kind === "place") return n((g) => out.place <= g);
  if (s.kind === "boss") return out.boss ? n((g) => out.place <= g) : 0;
  if (s.kind === "smash") return n((g) => out.broke >= g);
  if (s.kind === "fly") return n((g) => out.fly >= g);
  if (s.kind === "time") return n((g) => out.time <= g * 60);
  return out.time <= s.within * 60 ? n((g) => out.health >= g) : 0;
}
