// The props the curse views take (V2-17). The controllers build these from the
// game's snapshot and the curse desk; the views know nothing of where they
// come from.
import type {
  CurseCondition,
  CurseCounter,
  CursePenalty,
  CurseState,
  CurseTimer,
  EvidenceItem,
  EvidenceSource,
  EvidenceView,
  Handle,
  HandlingStatus,
  TextContent,
} from "@jetlag/ui";

export type {
  CastFlowState,
  CurseActionStatus,
} from "../lib/controllers/curse-desk.ts";
export type {
  CastModel,
  CastOptionView,
  CastPlanView,
  CurseView,
} from "../lib/controllers/curse-model.ts";

/** Who looks at the curse. A spectator reads. */
export type CurseViewer = "hider" | "seeker" | "spectator";

/** One curse as the page and the blocking sheet draw it. */
export interface CurseDetail {
  readonly id: string;
  readonly viewer: CurseViewer;
  readonly name: TextContent;
  readonly text: TextContent;
  readonly clarification: TextContent | undefined;
  readonly state: CurseState;
  readonly blocks: readonly ("questions" | "transit")[];
  readonly castAt: Temporal.Instant;
  /** Who cast it: the hider's team. */
  readonly castBy: TextContent;
  /** The evidence of the cast cost, with pictures. */
  readonly costEvidence: readonly EvidenceView[];
  readonly costRecord: TextContent | undefined;
  readonly costDice:
    | { readonly face: number; readonly source: "server" | "physical" }
    | undefined;
  readonly conditions: readonly CurseCondition[];
  readonly timers: readonly CurseTimer[];
  readonly counters: readonly CurseCounter[];
  readonly penalty: CursePenalty | undefined;
  /** Cast without a location check, for both sides to see. */
  readonly withoutCheck: boolean;
  /** The evidence of the claim, as pictures. */
  readonly claimEvidence: readonly EvidenceView[];
  readonly claim:
    | {
      readonly by: TextContent;
      readonly at: Temporal.Instant;
      readonly autoConfirm: CurseTimer | undefined;
    }
    | undefined;
  readonly handle: Handle;
  readonly live: boolean;
  readonly status: HandlingStatus;
  /** The files of this curse's clear on their way, for the seekers. */
  readonly evidence: readonly EvidenceItem[];
  readonly offline: boolean;
  /** The categories a Spotty Memory face can disable. */
  readonly categories: readonly string[];
}

/** What the people looking at a curse can do to it. */
export interface CurseActions {
  readonly onRequest: (source: EvidenceSource) => void;
  readonly onRemove: (id: string) => void;
  readonly onRetry: (id: string) => void;
  readonly onClaim: (caption: string) => void;
  readonly onDwell: () => void;
  readonly onSatisfy: (caption: string) => void;
  readonly onWatch: () => void;
  readonly onHangmanLost: () => void;
  readonly onDoorway: (name: string) => void;
  readonly onForced: () => void;
  readonly onMapping: (categories: readonly string[]) => void;
  readonly onRoll: (face?: number) => void;
  readonly onConfirm: () => void;
  readonly onDispute: () => void;
}
