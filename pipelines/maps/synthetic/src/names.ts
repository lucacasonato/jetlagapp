import type { Rng } from "./rng.ts";

const LATIN_START = [
  "Ber",
  "Kal",
  "Ost",
  "Wald",
  "Mar",
  "Sel",
  "Vin",
  "Hor",
  "Lan",
  "Dor",
  "Tal",
  "Ren",
  "Bris",
  "Fel",
  "Gor",
  "Mun",
  "Nor",
  "Pel",
  "Rav",
  "Sund",
];
const LATIN_MID = ["a", "en", "i", "o", "er", "u", "al", "ing", "ol", "an"];
const LATIN_END = [
  "dorf",
  "berg",
  "au",
  "wil",
  "ikon",
  "stein",
  "brunn",
  "hof",
  "tal",
  "see",
  "gen",
  "bach",
  "rain",
  "matt",
];
const LATIN_SUFFIX = [
  " Nord",
  " Süd",
  " Mitte",
  " Bahnhof",
  "-Dorf",
  " West",
  " Ost",
];

const KANJI = Array.from(
  "山川田中北南東西新大小橋町原岡島森林谷野池浜港松竹梅桜城宮神本高上下前後白黒青赤金石松崎沢",
);
const KANJI_END = ["駅前", "町", "台", "ヶ丘", "口", "通", "公園", "本町"];

/** A station or feature name. Not guaranteed unique. */
export function makeName(rng: Rng, script: "latin" | "kanji"): string {
  if (script === "latin") {
    let name = rng.pick(LATIN_START);
    if (rng.chance(0.5)) name += rng.pick(LATIN_MID);
    name += rng.pick(LATIN_END);
    if (rng.chance(0.2)) name += rng.pick(LATIN_SUFFIX);
    return name;
  }
  let name = "";
  const n = rng.int(1, 2);
  for (let i = 0; i < n; i++) name += rng.pick(KANJI);
  if (rng.chance(0.6)) name += rng.pick(KANJI_END);
  else name += rng.pick(KANJI);
  return name;
}

export const OPENING_HOURS = [
  "Mo-Fr 09:00-17:00",
  "Tu-Su 10:00-18:00; Mo off",
  "Mo-Sa 08:30-20:00",
  "Mo-Su 09:00-21:00",
  "24/7",
  "Mo-Fr 08:00-12:00,13:00-17:00",
];

export const LINE_PREFIX = ["S", "R", "T", "M", "L", "K"];
