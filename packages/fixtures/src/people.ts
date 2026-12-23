// Generated users with names in several scripts and abstract avatars.
// Names are user-entered data, not UI messages, so they are literals here.
import type { Id } from "@jetlag/rules";
import type { AvatarSpec, FixtureUser, NameScript } from "./model.ts";
import { FixtureRng } from "./seed.ts";
import { fixtureEpoch } from "./time.ts";

type NamePool = {
  readonly given: readonly string[];
  readonly family: readonly string[];
  /** Joins given and family name. */
  readonly join: string;
};

const POOLS: Readonly<Record<Exclude<NameScript, "mixed">, NamePool>> = {
  latin: {
    given: ["Mira", "Tobias", "Ana", "Lukas", "Sofia", "Jonas", "Elin", "Noor"],
    family: ["Okafor", "Brandt", "Silva", "Kowalski", "Moreau", "Lindqvist"],
    join: " ",
  },
  arabic: {
    given: ["ليلى", "يوسف", "مريم", "كريم", "هدى", "عمر"],
    family: ["الحداد", "النجار", "المصري", "القاسم", "الشامي"],
    join: " ",
  },
  cjk: {
    given: ["太郎", "花子", "美咲", "健", "伟", "芳", "민준", "서연"],
    family: ["田中", "佐藤", "王", "李", "张", "김", "박"],
    join: "",
  },
  cyrillic: {
    given: ["Анна", "Дмитрий", "Ольга", "Иван", "Катерина"],
    family: ["Петрова", "Смирнов", "Иванова", "Кузнецов"],
    join: " ",
  },
  devanagari: {
    given: ["आरव", "अनन्या", "रोहन", "प्रिया"],
    family: ["शर्मा", "वर्मा", "पटेल", "कुमार"],
    join: " ",
  },
};

/** Names that stress layout and text handling. */
export const EDGE_CASE_NAMES: readonly {
  readonly name: string;
  readonly script: NameScript;
}[] = [
  { name: "Li", script: "latin" },
  { name: "Q", script: "latin" },
  {
    name: "Maximiliane Bettina von Hohenzollern-Sigmaringen-Wolfsegg",
    script: "latin",
  },
  { name: "Donaudampfschifffahrtsgesellschaftskapitän", script: "latin" },
  { name: "محمد بن عبد الله بن عبد المطلب الهاشمي القرشي", script: "arabic" },
  { name: "Åsa Ö. Ñuñez", script: "latin" },
  { name: "Sam 🚆🎲", script: "mixed" },
  { name: "Noa עברית Noa", script: "mixed" },
  {
    name: "A name that goes on and on and on until it cannot fit anywhere",
    script: "latin",
  },
];

/** The scripts with a name pool. */
export const NAME_SCRIPTS = Object.keys(POOLS) as Exclude<
  NameScript,
  "mixed"
>[];

const PATTERNS: AvatarSpec["pattern"][] = [
  "rings",
  "stripes",
  "dots",
  "diamonds",
  "waves",
];

export function makeAvatar(rng: FixtureRng): AvatarSpec {
  return {
    seed: rng.hex(8),
    hue: rng.int(0, 359),
    pattern: rng.pick(PATTERNS),
  };
}

/**
 * An abstract avatar as an SVG string: a flat background and a pattern in
 * two hues. Self-contained, no external references.
 */
export function avatarSvg(avatar: AvatarSpec, size = 64): string {
  const bg = `hsl(${avatar.hue} 55% 82%)`;
  const fg = `hsl(${(avatar.hue + 40) % 360} 60% 38%)`;
  const parts: string[] = [];
  switch (avatar.pattern) {
    case "rings":
      for (const r of [12, 20, 28]) {
        parts.push(
          `<circle cx="32" cy="32" r="${r}" fill="none" stroke="${fg}" stroke-width="3"/>`,
        );
      }
      break;
    case "stripes":
      for (let x = -32; x < 64; x += 12) {
        parts.push(
          `<path d="M${x} 64 L${x + 32} 0" stroke="${fg}" stroke-width="5"/>`,
        );
      }
      break;
    case "dots":
      for (let y = 12; y < 64; y += 20) {
        for (let x = 12; x < 64; x += 20) {
          parts.push(`<circle cx="${x}" cy="${y}" r="6" fill="${fg}"/>`);
        }
      }
      break;
    case "diamonds":
      for (const s of [10, 22]) {
        parts.push(
          `<path d="M32 ${32 - s} L${32 + s} 32 L32 ${32 + s} L${
            32 - s
          } 32Z" fill="none" stroke="${fg}" stroke-width="3"/>`,
        );
      }
      break;
    case "waves":
      for (const y of [16, 32, 48]) {
        parts.push(
          `<path d="M0 ${y} Q16 ${
            y - 10
          } 32 ${y} T64 ${y}" fill="none" stroke="${fg}" stroke-width="4"/>`,
        );
      }
      break;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/>${
    parts.join("")
  }</svg>`;
}

export function fixtureId<K extends string>(
  prefix: string,
  rng: FixtureRng,
): Id<K> {
  return `${prefix}_${rng.hex(12)}` as Id<K>;
}

export type MakeUserOptions = {
  readonly script?: NameScript;
  readonly name?: string;
  /** Default: base deck unlocked, expansion not. */
  readonly unlocks?: { base: boolean; expansion1: boolean };
};

export function makeUser(
  rng: FixtureRng,
  options: MakeUserOptions = {},
): FixtureUser {
  const script = options.script ??
    rng.pick(NAME_SCRIPTS);
  let displayName = options.name;
  if (displayName === undefined) {
    const pool = POOLS[script === "mixed" ? "latin" : script];
    displayName = `${rng.pick(pool.given)}${pool.join}${rng.pick(pool.family)}`;
  }
  const unlocks = options.unlocks ?? { base: true, expansion1: false };
  const epoch = fixtureEpoch();
  return {
    id: fixtureId<"User">("usr", rng),
    displayName,
    script,
    avatar: makeAvatar(rng),
    unlocks: {
      base: unlocks.base ? epoch.subtract({ hours: 24 * 30 }) : null,
      expansion1: unlocks.expansion1 ? epoch.subtract({ hours: 24 * 7 }) : null,
    },
  };
}

/**
 * `count` users. Scripts rotate through Latin, Arabic, CJK, Cyrillic and
 * Devanagari so every set mixes them.
 */
export function makeUsers(seed: string, count: number): FixtureUser[] {
  const rng = new FixtureRng(`users/${seed}`);
  return Array.from(
    { length: count },
    (_, i) => makeUser(rng, { script: NAME_SCRIPTS[i % NAME_SCRIPTS.length]! }),
  );
}

/** One user per edge-case name. */
export function makeEdgeCaseUsers(seed: string): FixtureUser[] {
  const rng = new FixtureRng(`users-edge/${seed}`);
  return EDGE_CASE_NAMES.map((e) =>
    makeUser(rng, { script: e.script, name: e.name })
  );
}

let shared: readonly FixtureUser[] | undefined;

/**
 * The shared user set: 20 generated users followed by the edge-case users.
 * The same objects are returned on every call.
 */
export function fixtureUsers(): readonly FixtureUser[] {
  shared ??= [...makeUsers("shared", 20), ...makeEdgeCaseUsers("shared")];
  return shared;
}
