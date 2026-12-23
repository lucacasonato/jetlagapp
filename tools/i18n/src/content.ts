// Game content check (01 §0.6, I18N-04). Compares the rules catalogs (question
// categories, questions, cards) with `content/<locale>/*.json`, both ways:
//
// - every catalog ID has all of its required keys;
// - every content key belongs to a catalog ID;
// - every message variable exists in the catalog entry the key belongs to,
//   has the right kind of value, and every catalog message argument is used;
// - no message holds a literal number followed by a unit, except the listed
//   gaps (the catalog has no value for them yet).
//
// Review status is not checked here. I18N-02 owns `_review.json`.

import { parseMessage } from "messageformat";
import type { Model } from "messageformat";
import { FUNCTIONS } from "@jetlag/i18n";
import { resolveCatalogRef } from "@jetlag/rules";
import type {
  CardDef,
  CategoryDef,
  EffectSpec,
  QuestionCategory,
  QuestionDef,
} from "@jetlag/rules";
import { CatalogError, compileCatalog } from "./compile.ts";
import { KNOWN_LITERAL_UNITS } from "./literal_units.ts";

export { KNOWN_LITERAL_UNITS };

export interface ContentCatalog {
  readonly categories: readonly CategoryDef[];
  readonly questions: readonly QuestionDef[];
  readonly cards: readonly CardDef[];
}

/** The content files this check owns, as flat `key → MF2 message` maps. */
export interface ContentFiles {
  readonly questions: Readonly<Record<string, string>>;
  readonly cards: Readonly<Record<string, string>>;
  readonly conditions: Readonly<Record<string, string>>;
  readonly effects: Readonly<Record<string, string>>;
}

export const CONTENT_FILE_NAMES = [
  "questions",
  "cards",
  "conditions",
  "effects",
] as const satisfies readonly (keyof ContentFiles)[];

export interface ContentProblem {
  readonly file: string;
  readonly key: string;
  readonly message: string;
}

const UNITS = [
  "ft",
  "feet",
  "foot",
  "mi",
  "miles?",
  "m",
  "meters?",
  "metres?",
  "km",
  "kilometers?",
  "kilometres?",
  "cm",
  "inch(?:es)?",
  "yards?",
  "minutes?",
  "mins?",
  "hours?",
  "hrs?",
  "seconds?",
  "secs?",
  "liters?",
  "litres?",
  "mph",
  "km/h",
  "kph",
  "x",
].join("|");
const LITERAL_UNIT = new RegExp(
  `(?<![\\w$.])(?:\\d[\\d,]*(?:\\.\\d+)?|[¼½¾⅓⅔])\\s?(?:${UNITS})(?![A-Za-z])`,
  "u",
);

/** The first literal number with a unit in a message's text, if any. */
export function literalUnit(source: string): string | undefined {
  return LITERAL_UNIT.exec(source)?.[0];
}

// --- Message variables ----------------------------------------------------

/** How a message uses a variable: the function applied to it, or none. */
interface VariableUse {
  readonly fn: string | undefined;
}

/** External variables of a message, with every function applied to each. */
export function messageVariables(source: string): Map<string, VariableUse[]> {
  const message = parseMessage(source);
  const uses = new Map<string, VariableUse[]>();
  const locals = new Set<string>();
  const use = (name: string, fn: string | undefined) => {
    if (locals.has(name)) return;
    const list = uses.get(name) ?? [];
    list.push({ fn });
    uses.set(name, list);
  };
  const option = (value: Model.Literal | Model.VariableRef) => {
    if (value.type === "variable") use(value.name, undefined);
  };
  const expression = (e: Model.Expression) => {
    if (e.arg?.type === "variable") use(e.arg.name, e.functionRef?.name);
    for (const value of Object.values(e.functionRef?.options ?? {})) {
      option(value);
    }
  };
  for (const d of message.declarations) {
    expression(d.value);
    if (d.type === "local") locals.add(d.name);
  }
  const pattern = (p: Model.Pattern) => {
    for (const part of p) {
      if (typeof part === "string") continue;
      if (part.type === "markup") {
        for (const value of Object.values(part.options ?? {})) option(value);
      } else expression(part);
    }
  };
  if (message.type === "message") pattern(message.pattern);
  else for (const v of message.variants) pattern(v.value);
  return uses;
}

type ValueKind = "duration" | "distance" | "speed" | "number";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** The kind of a catalog value: a plain value or one value per size. */
function valueKind(v: unknown): ValueKind | undefined {
  if (typeof v === "number") return "number";
  if (v instanceof Temporal.Duration) return "duration";
  if (!isRecord(v)) return undefined;
  if ("imperial" in v && "metric" in v) {
    return isRecord(v["imperial"]) && v["imperial"]["unit"] === "mph"
      ? "speed"
      : "distance";
  }
  if ("unit" in v && "value" in v) return "distance";
  const bySize = ["S", "M", "L"].map((s) => valueKind(v[s]));
  return bySize.every((k) => k !== undefined && k === bySize[0])
    ? bySize[0]
    : undefined;
}

/** What a variable of a given kind may be used with. */
function fitsKind(use: VariableUse, kind: ValueKind): boolean {
  if (use.fn === undefined) return kind === "number";
  const spec = FUNCTIONS[use.fn];
  return spec !== undefined &&
    spec.operand === (kind === "number" ? "number" : kind);
}

// --- Expected keys --------------------------------------------------------

/** The catalog entry a key belongs to, and what its variables may be. */
interface Expectation {
  readonly file: keyof ContentFiles;
  readonly required: boolean;
  /** Variable name → kind of its value. `undefined` kind: any (supplied by the renderer). */
  readonly vars: ReadonlyMap<string, ValueKind | "text">;
  /** Group whose messages must use every variable it lists in `mustUse`. */
  readonly group: string;
}

/** Which variables each category's template takes. */
const TEMPLATE_VARS: Readonly<
  Record<QuestionCategory, { subject: boolean; distance: boolean }>
> = {
  matching: { subject: true, distance: false },
  measuring: { subject: true, distance: false },
  radar: { subject: false, distance: true },
  thermometer: { subject: false, distance: true },
  photo: { subject: true, distance: false },
  tentacle: { subject: true, distance: true },
};

interface Plan {
  readonly expected: Map<string, Expectation>;
  /** group → variables that at least one message of the group must use. */
  readonly mustUse: Map<string, Set<string>>;
  readonly problems: ContentProblem[];
}

function eachEffect(effects: readonly EffectSpec[]): EffectSpec[] {
  const out: EffectSpec[] = [];
  for (const effect of effects) {
    out.push(effect);
    if (effect.type === "gate" && effect.then) {
      out.push(...eachEffect([effect.then]));
    }
  }
  return out;
}

function plan(catalog: ContentCatalog): Plan {
  const expected = new Map<string, Expectation>();
  const mustUse = new Map<string, Set<string>>();
  const problems: ContentProblem[] = [];
  const add = (
    file: keyof ContentFiles,
    key: string,
    group: string,
    required: boolean,
    vars: ReadonlyMap<string, ValueKind | "text">,
  ) => {
    const had = expected.get(key);
    if (had !== undefined) {
      // A key shared by several cards (a condition used twice): merge.
      const merged = new Map(had.vars);
      for (const [name, kind] of vars) merged.set(name, kind);
      expected.set(key, {
        ...had,
        required: had.required || required,
        vars: merged,
      });
      return;
    }
    expected.set(key, { file, required, vars, group });
  };
  const need = (group: string, names: Iterable<string>) => {
    const set = mustUse.get(group) ?? new Set<string>();
    for (const n of names) set.add(n);
    mustUse.set(group, set);
  };

  // Questions.
  for (const category of catalog.categories) {
    const id = category.id;
    const group = `question.category.${id}`;
    const vars = new Map<string, ValueKind | "text">();
    const uses = TEMPLATE_VARS[id];
    if (uses.subject) vars.set("subject", "text");
    if (uses.distance) vars.set("distance", "distance");
    const questions = catalog.questions.filter((q) => q.category === id);
    const hasParam = questions.some((q) => q.param !== undefined);
    if (hasParam !== uses.distance) {
      problems.push({
        file: "questions",
        key: group,
        message: `catalog ${
          hasParam ? "has" : "has no"
        } question distances for ${id}, but the check expects ${
          uses.distance ? "some" : "none"
        }`,
      });
    }
    add("questions", `${group}.name`, group, true, new Map());
    add("questions", `${group}.template`, group, true, vars);
    need(`${group}.template`, vars.keys());
    for (const kind of category.answerKinds) {
      add("questions", `${group}.answer.${kind}`, group, true, new Map());
    }
  }
  for (const q of catalog.questions) {
    const group = `question.${q.id}`;
    const vars = new Map<string, ValueKind | "text">();
    if (q.param !== undefined && "imperial" in q.param) {
      vars.set("distance", "distance");
    }
    if (q.measures !== undefined) {
      if (q.measures.length !== 1) {
        problems.push({
          file: "questions",
          key: group,
          message: "the check supports one measure per question",
        });
      } else vars.set("measure", "distance");
    }
    for (const [name, value] of Object.entries(q.params ?? {})) {
      const kind = valueKind(value);
      if (kind === undefined) {
        problems.push({
          file: "questions",
          key: group,
          message: `param ${name} is not a number, speed or length`,
        });
      } else vars.set(name, kind);
    }
    const subjectRequired = TEMPLATE_VARS[q.category].subject ||
      (q.param !== undefined && "kind" in q.param);
    if (subjectRequired) {
      add("questions", `${group}.subject`, group, true, vars);
    }
    add("questions", `${group}.clarification`, group, false, vars);
    if (q.measures !== undefined) need(group, ["measure"]);
    need(group, Object.keys(q.params ?? {}));
  }

  // Cards and the texts that belong to a card's effects and costs.
  for (const card of catalog.cards) {
    const group = `card.${card.id}`;
    const vars = new Map<string, ValueKind | "text">();
    for (const [name, ref] of Object.entries(card.messageArgs)) {
      const kind = valueKind(resolveCatalogRef(card, ref));
      if (kind === undefined) {
        problems.push({
          file: "cards",
          key: group,
          message:
            `argument ${name}: ${ref} is not a number, duration or length`,
        });
      } else vars.set(name, kind);
    }
    need(group, vars.keys());
    add("cards", `${group}.name`, group, true, vars);
    add("cards", `${group}.text`, group, true, vars);
    const hasCost = card.costs.some((c) => c.type !== "none");
    if (hasCost) add("cards", `${group}.cost`, group, true, vars);
    if (card.hasClarification) {
      add("cards", `${group}.clarification`, group, true, vars);
    }
    for (const advice of card.removalAdvice ?? []) {
      add("cards", `${group}.removalAdvice.${advice}`, group, true, vars);
    }
    // Keys in other files that share this card's arguments and group.
    const secondary = (
      file: keyof ContentFiles,
      key: string,
    ) => add(file, key, group, true, vars);
    card.costs.forEach((cost, index) => {
      if (cost.type !== "condition") return;
      secondary("conditions", `condition.${cost.id}.label`);
      // A condition label is shared by every card with the condition, and it
      // takes the condition's own distance as `$distance`. A card that uses
      // `distance` for another value would fill the label with that value.
      const own = [cost.params?.minDistance, cost.params?.maxDistance]
        .some((d) => d !== undefined);
      const ref = card.messageArgs["distance"];
      if (
        own && ref !== undefined && !ref.startsWith(`costs[${index}].params.`)
      ) {
        problems.push({
          file: "cards",
          key: group,
          message:
            `argument distance is ${ref}, but condition ${cost.id} takes its own distance as $distance (costs[${index}].params)`,
        });
      }
    });
    for (const effect of eachEffect(card.effects)) {
      switch (effect.type) {
        case "gate":
          secondary(
            "effects",
            `clear.${effect.clear.requirementId}.requirement`,
          );
          break;
        case "timed_restriction":
        case "persistent_restriction":
        case "forced_action":
          secondary("effects", `effect.${effect.ruleId}`);
          break;
        case "next_question_constraint":
          secondary("effects", `effect.constraint.${effect.constraint}`);
          break;
        case "watch":
          secondary("effects", `effect.watch.${effect.failure}`);
          break;
        default:
          break;
      }
    }
  }
  return { expected, mustUse, problems };
}

/** Every content key the catalogs give a message to (reachable by catalog ID). */
export function expectedContentKeys(
  catalog: ContentCatalog,
): ReadonlySet<string> {
  return new Set(plan(catalog).expected.keys());
}

/** Problems in the catalogs' message arguments, before any content is read. */
export function catalogProblems(catalog: ContentCatalog): ContentProblem[] {
  return plan(catalog).problems;
}

/** Prefixes each content file may hold. */
const FILE_PREFIXES: Readonly<Record<keyof ContentFiles, readonly string[]>> = {
  questions: ["question."],
  cards: ["card."],
  conditions: ["condition."],
  effects: ["effect.", "clear."],
};

/** Checks content files against the catalog. Returns every problem found. */
export function checkContent(
  files: ContentFiles,
  catalog: ContentCatalog,
): ContentProblem[] {
  const { expected, mustUse, problems } = plan(catalog);
  const seen = new Map<string, keyof ContentFiles>();
  /** Group → variable names used by any of its messages. */
  const used = new Map<string, Set<string>>();
  const usedBy = (group: string) => {
    const set = used.get(group) ?? new Set<string>();
    used.set(group, set);
    return set;
  };

  for (const file of CONTENT_FILE_NAMES) {
    const messages = files[file];
    for (const [key, source] of Object.entries(messages)) {
      const where = { file, key };
      if (key === "$schema") continue;
      if (!FILE_PREFIXES[file].some((p) => key.startsWith(p))) {
        problems.push({
          ...where,
          message: `key does not belong in ${file}.json`,
        });
        continue;
      }
      const other = seen.get(key);
      if (other !== undefined) {
        problems.push({ ...where, message: `key is also in ${other}.json` });
      }
      seen.set(key, file);
      const want = expected.get(key);
      if (want === undefined) {
        problems.push({ ...where, message: "no catalog ID has this key" });
        continue;
      }
      if (want.file !== file) {
        problems.push({
          ...where,
          message: `key belongs in ${want.file}.json`,
        });
      }
      if (typeof source !== "string") continue;
      let uses: Map<string, VariableUse[]>;
      try {
        uses = messageVariables(source);
      } catch {
        continue; // compileCatalog reports syntax errors below
      }
      for (const [name, list] of uses) {
        const kind = want.vars.get(name);
        if (kind === undefined) {
          problems.push({
            ...where,
            message:
              `variable $${name} is not an argument of its catalog entry`,
          });
          continue;
        }
        usedBy(want.group).add(name);
        usedBy(key).add(name);
        if (kind === "text") continue;
        for (const u of list) {
          if (!fitsKind(u, kind)) {
            problems.push({
              ...where,
              message: `$${name} is a ${kind} but is used ${
                u.fn === undefined ? "without a function" : `with :${u.fn}`
              }`,
            });
          }
        }
      }
      const literal = literalUnit(source);
      const known = KNOWN_LITERAL_UNITS.has(key);
      if (literal !== undefined && !known) {
        problems.push({
          ...where,
          message: `literal number and unit "${literal}": use a catalog value`,
        });
      }
      if (literal === undefined && known) {
        problems.push({
          ...where,
          message:
            "no literal number and unit left: remove it from KNOWN_LITERAL_UNITS",
        });
      }
    }
  }

  for (const [key, want] of expected) {
    if (want.required && !(key in files[want.file])) {
      problems.push({ file: want.file, key, message: "missing from content" });
    }
  }
  for (const key of KNOWN_LITERAL_UNITS) {
    if (!expected.has(key)) {
      problems.push({
        file: "-",
        key,
        message: "KNOWN_LITERAL_UNITS names a key the catalog does not have",
      });
    }
  }
  // Every catalog argument is used by some message of its group.
  for (const [group, names] of mustUse) {
    for (const name of names) {
      if (!usedBy(group).has(name)) {
        problems.push({
          file: "-",
          key: group,
          message: `catalog argument ${name} is not used by any message`,
        });
      }
    }
  }

  // MF2 syntax and function checks, one file at a time.
  for (const file of CONTENT_FILE_NAMES) {
    try {
      compileCatalog(files[file], {
        runtimeModule: "@jetlag/i18n",
        sourceName: `${file}.json`,
      });
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      for (const p of error.problems) {
        problems.push({ file, key: p.key, message: p.message });
      }
    }
  }
  return problems;
}

/** Reads `<dir>/{questions,cards,conditions,effects}.json`. */
export async function readContentFiles(dir: URL): Promise<ContentFiles> {
  const read = async (name: string): Promise<Record<string, string>> =>
    JSON.parse(await Deno.readTextFile(new URL(name + ".json", dir)));
  return {
    questions: await read("questions"),
    cards: await read("cards"),
    conditions: await read("conditions"),
    effects: await read("effects"),
  };
}
