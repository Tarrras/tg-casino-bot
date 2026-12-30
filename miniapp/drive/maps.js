// Every map is a few lines of data; world.js grows the land, the road and everything that stands along it.
// shape: how tall the hills are and how long their waves; road: asphalt, dirt, snow; props: what stands along the road.
export const BIOMES = {
  farm: {
    grip: 1, off: 0.72, hills: 26, wave: 620, rough: 1,
    grass: [0x7f9140, 0xa39c4c, 0x657a34], fields: [0xc7a24e, 0x7d8f3a, 0x6b4f35, 0xb7b04c], dirt: 0x8a6d4a, rock: 0x7d7364, tuft: 0xa0a552,
    leaf: { oak: 0x86a644, poplar: 0x93ad4a },
    tree: ["oak", "poplar"], trees: 2600, houses: "village",
    line: { fence: 5, hay: 3, barrel: 1.4, tyres: 1.6, crate: 2, sign: 1, cone: 0.8, scarecrow: 0.5, stand: 0.8, shed: 0.7, pole: 0.6 },
  },
};
/** Light of a map. sun: direction and colour, sky: zenith, horizon, haze: how far one can see (m), glow: colour of the haze towards the sun. */
export const SKIES = {
  evening: { sun: [-0.62, 0.46, 0.55], sunColor: 0xffcf9a, power: 7.5, zenith: 0x1f5fc0, horizon: 0xf2c590, glow: 0xffa04a, ground: 0x7a6a48, fill: 1, haze: 1500, clouds: 0.3, exposure: 0.92 },
  day: { sun: [0.45, 0.72, 0.4], sunColor: 0xfff1da, power: 6.5, zenith: 0x2d6fc4, horizon: 0xc4dcef, glow: 0xe8efF2, ground: 0x6d7050, fill: 1, haze: 1700, clouds: 0.45, exposure: 0.95 },
};
export const MAPS = [
  { id: "hutir", name: "Хутір Перевертайлівка", note: "Поля, сіно, сараї. Паркани тут не доживають до фінішу", seed: 11, biome: "farm", road: "asphalt", width: 11, laps: 2, sky: "evening", length: [2500, 3300] },
];
export const mapById = (id) => MAPS.find((m) => m.id === id);
