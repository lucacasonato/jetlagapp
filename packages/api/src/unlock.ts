// Unlock and entitlement routes (05 §4.2, §6): the user side (editions,
// challenges, answers, `GET /v1/me/entitlements`) and the admin side (bank
// import, retire and activate, per-entry stats).
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { zPage, zPageQuery } from "./pagination.ts";
import {
  MAX_ANSWER_LENGTH,
  MAX_IMPORT_ROWS,
  zBankIssue,
  zEdition,
  zEditionId,
  zImportRow,
  zPosition,
  zProduct,
} from "./unlock-bank.ts";

export const zEntitlementSource = z.enum(["challenge", "admin", "promo"]);

export const zEntitlementGrant = z.object({
  product: zProduct,
  source: zEntitlementSource,
  grantedAt: zInstant,
}).strict();
export type EntitlementGrant = z.infer<typeof zEntitlementGrant>;

export const zUnlockStatus = z.object({
  /** Set while the cooldown or lockout blocks new answers. */
  cooldownUntil: zInstant.nullable(),
  lockedUntil: zInstant.nullable(),
  skipsRemaining: z.number().int().min(0),
}).strict();
export type UnlockStatus = z.infer<typeof zUnlockStatus>;

export const zUnlockEdition = z.object({
  id: z.string(),
  product: zProduct,
  language: z.string(),
  printRunLabel: z.string().nullable(),
  coverImage: z.string().nullable(),
  /** The user already has the product of this edition. */
  unlocked: z.boolean(),
}).strict();

export const zChallengeRequest = z.object({
  product: zProduct,
  editionId: zEditionId,
  /** Trade the open challenge for a different one. Counts towards the daily skips. */
  skip: z.boolean().default(false),
}).strict();

export const zChallenge = z.object({
  challengeId: z.string(),
  prompt: z.object({
    component: z.string(),
    page: z.number().int(),
    line: z.number().int(),
    word: z.number().int(),
    /** Id of the line-counting rule, explained in `messages/en/unlock.json`. */
    lineRule: z.string(),
  }).strict(),
  expiresAt: zInstant,
  skipsRemaining: z.number().int().min(0),
}).strict();

export const zAnswerRequest = z.object({
  id: z.string(),
  answer: z.string().min(1).max(MAX_ANSWER_LENGTH),
}).strict();

export const zAnswerResult = z.object({
  ok: z.boolean(),
  /** After a wrong answer: the block that now applies, if any. */
  cooldownUntil: zInstant.nullable(),
  lockedUntil: zInstant.nullable(),
}).strict();

export const entitlementRoutes = {
  list: route({
    method: "GET",
    path: "/v1/me/entitlements",
    summary: "Products the signed-in user has unlocked",
    tags: ["me"],
    policy: { kind: "user", verified: true },
    output: z.object({ items: z.array(zEntitlementGrant) }),
  }),
};

export const unlockRoutes = {
  editions: route({
    method: "GET",
    path: "/v1/unlock/editions",
    summary:
      "Editions that can be unlocked, and the state of the user's limits",
    tags: ["unlock"],
    policy: { kind: "user", verified: true },
    output: z.object({
      items: z.array(zUnlockEdition),
      status: zUnlockStatus,
    }),
  }),
  challenge: route({
    method: "POST",
    path: "/v1/unlock/challenges",
    summary: "Get a page, line and word to look up in the printed edition",
    tags: ["unlock"],
    policy: { kind: "user", verified: true, rateLimit: "user.default" },
    input: zChallengeRequest,
    output: zChallenge,
    errors: problemErrors(
      "unlock.edition_not_found",
      "unlock.already_unlocked",
      "unlock.revoked",
      "unlock.cooldown",
      "unlock.locked_out",
      "unlock.attempt_limit",
      "unlock.skip_limit",
      "unlock.no_entries",
    ),
  }),
  answer: route({
    method: "POST",
    path: "/v1/unlock/challenges/{id}/answer",
    summary: "Answer a challenge. One answer per challenge",
    tags: ["unlock"],
    policy: { kind: "user", verified: true, rateLimit: "user.default" },
    input: zAnswerRequest,
    output: zAnswerResult,
    errors: problemErrors(
      "unlock.challenge_not_found",
      "unlock.challenge_expired",
      "unlock.challenge_answered",
      "unlock.cooldown",
      "unlock.locked_out",
      "unlock.attempt_limit",
    ),
  }),
};

// --- admin ---

const zEntries = z.array(zPosition).min(1).max(MAX_IMPORT_ROWS);

export const zImportRequest = z.object({
  edition: zEdition,
  rows: z.array(zImportRow).max(MAX_IMPORT_ROWS),
  /** Report what would change, write nothing. */
  dryRun: z.boolean().default(false),
}).strict();

export const zImportReport = z.object({
  editionId: z.string(),
  dryRun: z.boolean(),
  /** Written to the database. `false` for a dry run. */
  applied: z.boolean(),
  importId: z.string().nullable(),
  editionCreated: z.boolean(),
  editionChanged: z.boolean(),
  counts: z.object({
    added: z.number().int(),
    changed: z.number().int(),
    retired: z.number().int(),
    reactivated: z.number().int(),
    unchanged: z.number().int(),
  }).strict(),
  added: z.array(zPosition),
  changed: z.array(zPosition),
  retired: z.array(zPosition),
  reactivated: z.array(zPosition),
  activeEntries: z.number().int(),
  minActiveEntries: z.number().int(),
  issues: z.array(zBankIssue),
}).strict();
export type ImportReport = z.infer<typeof zImportReport>;

export const zEntryStats = z.object({
  id: z.string(),
  component: z.string(),
  page: z.number().int(),
  line: z.number().int(),
  word: z.number().int(),
  active: z.boolean(),
  retiredReason: z.string().nullable(),
  issued: z.number().int(),
  answered: z.number().int(),
  correct: z.number().int(),
  /** Success rate far above the edition's average: a leak is likely. */
  autoRetireCandidate: z.boolean(),
}).strict();
export type EntryStats = z.infer<typeof zEntryStats>;

export const adminUnlockRoutes = {
  import: route({
    method: "POST",
    path: "/admin/unlock/imports",
    summary: "Import the bank of one edition, or preview the diff",
    tags: ["admin"],
    policy: { kind: "admin", scope: "unlock" },
    input: zImportRequest,
    output: zImportReport,
    errors: problemErrors("unlock.import_invalid", "unlock.edition_conflict"),
  }),
  retire: route({
    method: "POST",
    path: "/admin/unlock/editions/{editionId}/entries/retire",
    summary: "Retire bank entries",
    tags: ["admin"],
    policy: { kind: "admin", scope: "unlock" },
    input: z.object({
      editionId: zEditionId,
      entries: zEntries,
      reason: z.string().min(1).max(200),
    }).strict(),
    output: z.object({ changed: z.number().int() }),
    errors: problemErrors("unlock.entry_not_found", "unlock.edition_not_found"),
  }),
  activate: route({
    method: "POST",
    path: "/admin/unlock/editions/{editionId}/entries/activate",
    summary: "Reactivate retired bank entries",
    tags: ["admin"],
    policy: { kind: "admin", scope: "unlock" },
    input: z.object({ editionId: zEditionId, entries: zEntries }).strict(),
    output: z.object({ changed: z.number().int() }),
    errors: problemErrors("unlock.entry_not_found", "unlock.edition_not_found"),
  }),
  setEdition: route({
    method: "POST",
    path: "/admin/unlock/editions/{editionId}/state",
    summary: "Switch an edition on or off. Switching on needs enough entries",
    tags: ["admin"],
    policy: { kind: "admin", scope: "unlock" },
    input: z.object({ editionId: zEditionId, active: z.boolean() }).strict(),
    output: z.object({
      editionId: z.string(),
      active: z.boolean(),
      activeEntries: z.number().int(),
      minActiveEntries: z.number().int(),
    }).strict(),
    errors: problemErrors(
      "unlock.edition_not_found",
      "unlock.coverage_too_low",
    ),
  }),
  entries: route({
    method: "GET",
    path: "/admin/unlock/editions/{editionId}/entries",
    summary: "Usage statistics per bank entry",
    tags: ["admin"],
    policy: { kind: "admin", scope: "unlock" },
    input: zPageQuery.extend({ editionId: zEditionId }),
    output: zPage(zEntryStats),
    errors: problemErrors("unlock.edition_not_found"),
  }),
};
