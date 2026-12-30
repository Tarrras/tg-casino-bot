// Every map is a few lines of data; world.js grows the land, the road and everything that stands along it.
// Biome: hills: how tall, wave: how long, road grip, colours, trees; sea: water level; fields: ploughed squares.
const tree = (kinds, leaf, trees = 2600) => ({ tree: kinds, leaf, trees });
export const BIOMES = {
  farm: { grip: 1, off: 0.74, hills: 26, wave: 620, rough: 1, grass: [0x7f9140, 0xa39c4c, 0x657a34], fields: [0xc7a24e, 0x7d8f3a, 0x6b4f35, 0xb7b04c], dirt: 0x8a6d4a, rock: 0x7d7364, tuft: 0xa0a552, ...tree(["oak", "poplar"], { oak: 0x86a644, poplar: 0x93ad4a }) },
  green: { grip: 1, off: 0.74, hills: 34, wave: 560, rough: 1.2, grass: [0x5f8a38, 0x7d9c46, 0x4c7030], dirt: 0x7a6244, rock: 0x777a76, tuft: 0x7fa04a, ...tree(["oak", "birch", "fir"], { oak: 0x6f9c3c, birch: 0x9cb852, fir: 0x3f6b3c }, 3400) },
  autumn: { grip: 0.98, off: 0.7, hills: 30, wave: 520, rough: 1.2, grass: [0x93803a, 0xa88a42, 0x74682f], dirt: 0x6e5138, rock: 0x77706a, tuft: 0xb59a4c, ...tree(["oak", "birch", "maple"], { oak: 0xd08a2c, birch: 0xe0b23a, maple: 0xc44a22 }, 3400) },
  snow: { grip: 0.86, off: 0.68, hills: 40, wave: 560, rough: 1, grass: [0xdfe7f0, 0xeef3f8, 0xc9d6e4], dirt: 0xb9b6b0, rock: 0x6f7780, tuft: 0, white: 1, ...tree(["fir", "birch"], { fir: 0x5d8270, birch: 0xe6edf2 }, 3000) },
  desert: { grip: 0.98, off: 0.66, hills: 30, wave: 480, rough: 1.8, grass: [0xd2a162, 0xdfb377, 0xb98549], dirt: 0xb5814c, rock: 0xa8593a, tuft: 0xb59a5a, sparse: 1, ...tree(["dead"], { dead: 0x9a8a70 }, 500) },
  coast: { grip: 1, off: 0.7, hills: 30, wave: 540, rough: 0.8, sea: -1.5, grass: [0x6f9c48, 0xd9c48a, 0x5f8c42], dirt: 0xd6bd84, rock: 0x8d857a, tuft: 0x8fae58, ...tree(["palm", "oak"], { palm: 0x6fa23c, oak: 0x6f9c3c }, 2400) },
  city: { grip: 1.02, off: 0.86, hills: 12, wave: 700, rough: 0.3, grass: [0x6f7f56, 0x7d7a70, 0x66684f], dirt: 0x77736c, rock: 0x77736c, tuft: 0x7d9150, ...tree(["oak", "poplar"], { oak: 0x6f9244, poplar: 0x7d9a48 }, 1200) },
  japan: { grip: 1, off: 0.74, hills: 38, wave: 480, rough: 1, grass: [0x6d9a4c, 0x86ab56, 0x567f3e], dirt: 0x7a6348, rock: 0x70757a, tuft: 0x8fb45c, ...tree(["sakura", "fir", "sakura"], { sakura: 0xf2a3bd, fir: 0x44704a }, 3000) },
  spooky: { grip: 0.95, off: 0.68, hills: 26, wave: 460, rough: 1.6, grass: [0x566042, 0x6a6a48, 0x434c36], dirt: 0x4f4438, rock: 0x5c5c62, tuft: 0x7f8055, ...tree(["dead", "maple", "fir"], { dead: 0x6a6058, maple: 0xa8481e, fir: 0x35523c }, 2800) },
  alps: { grip: 1, off: 0.72, hills: 74, wave: 620, rough: 1.4, grass: [0x6c9444, 0x87a852, 0x55793a], dirt: 0x83705a, rock: 0x85888c, tuft: 0x8dae58, peaks: 1, ...tree(["fir", "fir", "birch"], { fir: 0x3d6b42, birch: 0x9cb852 }, 3400) },
  canyon: { grip: 0.98, off: 0.68, hills: 62, wave: 420, rough: 2, grass: [0xb9683c, 0xcf8450, 0x9a4f2e], dirt: 0xa8663e, rock: 0x8c4028, tuft: 0x9c8a4a, sparse: 1, ...tree(["dead"], { dead: 0x8a7a60 }, 400) },
  moon: { grip: 0.9, off: 0.8, hills: 26, wave: 300, rough: 2.6, grass: [0x8b8a88, 0x9c9a97, 0x6f6e6d], dirt: 0x7a7876, rock: 0x5f5e5d, tuft: 0, ...tree(["dead"], { dead: 0x9a9a9a }, 0) },
};
/** Light of a map. sun: direction and colour, sky: zenith, horizon, haze: how far one can see (m), glow: colour of the haze towards the sun, lights: lamps and windows are on. */
const S = (sun, sunColor, power, zenith, horizon, glow, ground, haze, clouds, exposure, more) => ({ sun, sunColor, power, zenith, horizon, glow, ground, fill: 1, haze, clouds, exposure, lights: 0, ...more });
export const SKIES = {
  evening: S([-0.62, 0.46, 0.55], 0xffcf9a, 7.5, 0x1f5fc0, 0xf2c590, 0xffa04a, 0x7a6a48, 1500, 0.3, 0.92),
  day: S([0.45, 0.72, 0.4], 0xfff1da, 6.5, 0x2d6fc4, 0xc4dcef, 0xe8eff2, 0x6d7050, 1700, 0.45, 0.95),
  morning: S([0.7, 0.34, -0.5], 0xffe0b0, 6.4, 0x4a86cc, 0xf3dcc0, 0xffd9a0, 0x74745a, 1000, 0.4, 0.98),
  sunset: S([-0.8, 0.24, 0.3], 0xff9a5a, 7, 0x3a3f8f, 0xf08a62, 0xff6a3a, 0x7a5a50, 1300, 0.42, 1, { lights: 0.5 }),
  grey: S([0.3, 0.8, 0.3], 0xe8eef2, 3.2, 0x7d93a6, 0xb9c4cc, 0xc8d0d4, 0x6a6c64, 700, 0.75, 1.05, { fill: 1.4, lights: 0.4 }),
  frost: S([0.6, 0.36, 0.45], 0xfff0dc, 5.2, 0x4a8ad0, 0xdfeaf5, 0xfff0dc, 0xb8c6d4, 1300, 0.35, 0.8),
  night: S([-0.4, 0.62, 0.5], 0xa9c4ff, 1.9, 0x0a1530, 0x24365e, 0x3a5488, 0x1c2230, 900, 0.35, 1.25, { fill: 1.1, lights: 1, night: 1 }),
  neon: S([0.4, 0.6, -0.5], 0xc8b0ff, 1.7, 0x120c30, 0x5a2f72, 0xb0488a, 0x241c34, 800, 0.3, 1.25, { fill: 1.2, lights: 1, night: 1 }),
  spooky: S([-0.5, 0.5, 0.4], 0xc6d8a8, 2.2, 0x18242e, 0x5a6a5c, 0x93a070, 0x2c3228, 380, 0.6, 1.2, { fill: 1.2, lights: 1, night: 1 }),
  space: S([0.6, 0.5, 0.4], 0xffffff, 8, 0x010206, 0x07090f, 0x20242c, 0x55534f, 6000, -0.4, 0.9, { fill: 0.7, lights: 1, stars: 1 }),
};
const M = (id, name, note, biome, sky, seed, places, more) => ({ id, name, note, biome, sky, seed, places: places.split(" "), road: "asphalt", width: 16, laps: 2, length: [2300, 3000], ...more });
export const MAPS = [
  M("hutir", "Хутір Перевертайлівка", "Поля, сіно, сараї. Паркани не доживають до фінішу", "farm", "evening", 17, "fair farm village forest pumpkins fuel farm"),
  M("karpaty", "Полонина Крутенька", "Гори, смереки і туристи, які вчасно відбігли", "alps", "morning", 2, "camp forest village resort forest fuel camp", { weather: "leaves" }),
  M("rajon", "Спальний район", "Панельки, маршрутки й чужі припарковані авто", "city", "day", 23, "town centre town fuel works town roadworks", { sway: 0 }),
  M("odesa", "Пляж Привоз", "Море, парасольки, човни. Рушники займайте зранку", "coast", "day", 4, "beach fair harbour beach fishing village beach"),
  M("osin", "Осіння діброва", "Листя, колоди й гриби. Гальма теж осінні", "autumn", "evening", 9, "forest village camp forest pumpkins forest farm", { weather: "leaves" }),
  M("zvalyshche", "Звалище «Останній шанс»", "Сюди приїжджають самі, а їдуть уже частинами", "city", "sunset", 21, "scrap works scrap fuel quarry scrap roadworks", { road: "dirt", sway: 0.4 }),
  M("zyma", "Зимовий хутір", "Сніговики по обидва боки, лід посередині", "snow", "frost", 10, "winter forest winter camp fuel winter forest", { road: "snow", weather: "snow" }),
  M("misto", "Нічне місто", "Хмарочоси, вивіски і жодного патруля", "city", "night", 6, "downtown centre town downtown fuel centre roadworks", { sway: 0 }),
  M("tokio", "Токіо за борщем", "Неон, базари і дощ, якого не обіцяли", "city", "neon", 13, "bazaar downtown temple bazaar centre downtown harbour", { weather: "rain", tune: { grip: 0.93 }, sway: 0 }),
  M("sakura", "Сакура-сан", "Пелюстки, пагоди, ліхтарі. Кланяйся після удару", "japan", "morning", 1, "temple fishing forest temple village bazaar forest", { weather: "petals" }),
  M("dykyi", "Дикий Захід", "Салун, кактуси й перестрілка бамперами", "desert", "evening", 14, "west cacti quarry west airfield cacti fuel", { road: "dirt" }),
  M("kanion", "Червоний каньйон", "Скелі не ламаються. Перевіряли багато разів", "canyon", "evening", 20, "cacti quarry west cacti camp quarry airfield", { road: "dirt" }),
  M("letovyshche", "Кладовище літаків", "Старі лайнери серед пустелі й багато балонів", "desert", "day", 22, "airfield scrap airfield cacti fuel airfield quarry", { sway: 0.4 }),
  M("port", "Вантажний порт", "Контейнери, крани і дуже вузьке терпіння охорони", "coast", "grey", 8, "harbour works harbour town harbour fishing fuel", { weather: "rain", tune: { grip: 0.92 }, sway: 0 }),
  M("tropiky", "Острів Кокос", "Пальми, бунгало й нуль страховки", "coast", "morning", 19, "beach fishing beach camp fair beach temple", { road: "dirt" }),
  M("alpy", "Альпійський серпантин", "Вгору весело, вниз страшно", "alps", "day", 7, "resort forest winter resort quarry forest camp"),
  M("kurort", "Лижна траса", "Замість підйомника в тебе нітро", "snow", "day", 12, "resort winter forest resort xmas forest camp", { road: "snow", weather: "snow" }),
  M("rizdvo", "Різдвяна ніч", "Гірлянди, коробки й подарунки на капоті", "snow", "night", 24, "xmas winter forest xmas centre winter park", { road: "snow", weather: "snow" }),
  M("hellouin", "Гарбузова ніч", "Туман, гарбузи й дуже тихі сусіди", "spooky", "spooky", 16, "graves pumpkins forest graves village castle pumpkins"),
  M("zamok", "Лицарський турнір", "Замки, намети й кінь на 300 сил", "green", "day", 11, "castle fair forest castle farm village castle", { road: "dirt" }),
  M("park", "Луна-парк", "Оглядове колесо, кіоски й сварливі касири", "green", "sunset", 15, "park stadium fair park centre stadium", { sway: 0.4 }),
  M("avtodrom", "Автодром імені Бампера", "Трибуни, шини й справжній асфальт", "green", "grey", 18, "stadium roadworks stadium works stadium scrap fuel", { weather: "rain", width: 18, tune: { grip: 0.94 }, sway: 0 }),
  M("misiac", "Місяць, база «Сало-1»", "Стрибки довгі, сервіс далекий", "moon", "space", 3, "moon craters moon airfield craters moon craters", { road: "dirt", gravity: 0.5, sway: 0.4 }),
];
export const mapById = (id) => MAPS.find((m) => m.id === id);
