// A cast curse for the page and the blocking sheet (03 §2.9.7): the model's
// curse, with the pictures made for this viewer and the words of the people.
// Pure: the pictures and the names come in as functions.
import { defaultMapping, type Size } from "@jetlag/rules";
import type { EvidenceItem, EvidenceView, HandlingStatus } from "@jetlag/ui";
import { ref } from "../screens.ts";
import type { CurseActionStatus } from "./curse-desk.ts";
import type { CurseView, EvidenceRef } from "./curse-model.ts";
import { userText } from "./user-text.ts";
import type { CurseDetail, CurseViewer } from "../../views/curses.ts";

export interface DetailContext {
  readonly viewer: CurseViewer;
  readonly size: Size;
  /** The name of a member, by membership id. */
  nameOf(membershipId: string): string;
  /** The address of the preview of a file, by media id, once it is known. */
  src(mediaId: string): string | undefined;
  readonly status: CurseActionStatus;
  readonly evidence: readonly EvidenceItem[];
  readonly offline: boolean;
}

function pictureOf(
  item: EvidenceRef,
  context: DetailContext,
  index: number,
): EvidenceView {
  if (item.kind === "text" || item.kind === "link") {
    return {
      id: item.id,
      kind: "text",
      alt: ref("game.curse.evidence.note"),
      caption: userText(item.ref),
    };
  }
  if (item.kind === "number") {
    return {
      id: item.id,
      kind: "number",
      alt: ref("game.curse.evidence.note"),
      caption: userText(item.ref),
    };
  }
  const src = context.src(item.ref);
  return {
    id: item.id,
    kind: item.kind === "video" ? "video" : "photo",
    ...(src === undefined ? {} : { src }),
    alt: ref(
      item.kind === "video"
        ? "game.curse.evidence.video"
        : "game.curse.evidence.photo",
      { n: index + 1 },
    ),
    ...(item.caption === undefined ? {} : { caption: userText(item.caption) }),
  };
}

export function detailOf(view: CurseView, context: DetailContext): CurseDetail {
  const status: HandlingStatus = {
    pending: context.status.pending,
    refused: context.status.refused,
  };
  const record = view.cost.record;
  return {
    id: view.id,
    viewer: context.viewer,
    name: view.name,
    text: view.text,
    clarification: view.clarification,
    state: view.state,
    blocks: view.blocks,
    castAt: view.castAt,
    castBy: ref("game.curse.byHider"),
    costEvidence: view.cost.evidence.map((e, i) => pictureOf(e, context, i)),
    costRecord: record === null
      ? undefined
      : typeof record === "number"
      ? ref("game.curse.cost.recordNumber", { value: record })
      : userText(record),
    costDice: view.cost.dice ?? undefined,
    conditions: view.conditions,
    timers: view.timers,
    counters: view.counters,
    penalty: view.penalty,
    withoutCheck: view.cost.asserted.length > 0,
    claimEvidence: (view.claim?.evidence ?? []).map((e, i) =>
      pictureOf(e, context, i)
    ),
    claim: view.claim === undefined ? undefined : {
      by: userText(context.nameOf(view.claim.by)),
      at: view.claim.at,
      autoConfirm: view.claim.autoConfirm,
    },
    handle: view.handle,
    live: view.live,
    status,
    evidence: context.evidence,
    offline: context.offline,
    categories: defaultMapping(context.size),
  };
}
