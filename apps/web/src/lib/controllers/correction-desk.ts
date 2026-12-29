// The correction desk of the open game (V2-17): the choices in the request
// sheet and what the players do to requests and disputes. It builds each
// intent and sends it through the game controller's outbox. Views get the
// snapshot and call these methods; they never see the outbox.
//
// Proposing, approving, rejecting and opening a dispute are judged at receipt
// (01 §8.6): they are queued, so a request made offline goes out later, and a
// refusal comes back on the record. The host's override is online only: the
// server decides at once, so its refusal is said here.
import {
  intentPayload,
  IntentRejectedError,
  OfflineRefusal,
  type SyncState,
} from "@jetlag/client";
import type { MsgRef } from "@jetlag/i18n";
import type { DisputeSubject } from "@jetlag/rules";
import { CLOSED_DRAFT, type ProposalDraft } from "@jetlag/ui/corrections";
import { ref } from "../screens.ts";
import {
  correctionRefusal,
  type Preset,
  presetFor,
  proposalIntent,
} from "./correction-model.ts";
import { ruleOf } from "./curse-desk.ts";
import type { GameController } from "./game.ts";

export interface CorrectionDeskOptions {
  game: GameController;
  connectivity: {
    state(): SyncState;
    onChange(listener: (state: SyncState) => void): () => void;
  };
}

/** What the host's override of one request is doing. */
export interface OverrideStatus {
  readonly sending: boolean;
  readonly refused: MsgRef | undefined;
}

type Listener = () => void;

export class CorrectionDesk {
  readonly #o: CorrectionDeskOptions;
  readonly #listeners = new Set<Listener>();
  readonly #stops: (() => void)[] = [];
  #draft: ProposalDraft = CLOSED_DRAFT;
  #sending = false;
  #failure: MsgRef | undefined;
  #overrides = new Map<string, OverrideStatus>();

  constructor(options: CorrectionDeskOptions) {
    this.#o = options;
    this.#stops.push(
      options.game.onChange(() => this.#changed()),
      options.connectivity.onChange(() => this.#changed()),
    );
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  stop(): void {
    for (const stop of this.#stops) stop();
    this.#listeners.clear();
  }

  // -- reading ----------------------------------------------------------------

  /** The sheet's choices. */
  draft(): ProposalDraft {
    return this.#draft;
  }

  get sending(): boolean {
    return this.#sending;
  }

  get failure(): MsgRef | undefined {
    return this.#failure;
  }

  get offline(): boolean {
    return this.#o.connectivity.state().kind === "offline";
  }

  /** What the host's overrides are doing, by correction. */
  overrides(): ReadonlyMap<string, OverrideStatus> {
    return this.#overrides;
  }

  // -- the sheet --------------------------------------------------------------

  /**
   * Opens the sheet. With a preset (from a question, a curse or a dispute) it
   * starts on the details of that kind, with the thing already chosen.
   */
  open(preset: Preset = {}): void {
    const known = preset.kind !== undefined;
    this.#failure = undefined;
    this.#draft = {
      ...CLOSED_DRAFT,
      open: true,
      kind: preset.kind,
      target: preset.target,
      dispute: preset.dispute,
      step: known ? 1 : 0,
    };
    this.#changed();
  }

  /** Opens the sheet for the subject of a dispute, to settle it. */
  openFor(disputeId: string, subject: DisputeSubject): void {
    this.open({ ...presetFor(subject), dispute: disputeId });
  }

  set(patch: Partial<Omit<ProposalDraft, "open">>): void {
    this.#draft = { ...this.#draft, ...patch };
    this.#changed();
  }

  close(): void {
    this.#draft = CLOSED_DRAFT;
    this.#failure = undefined;
    this.#changed();
  }

  /** Sends the request. The sheet closes: the Corrections screen follows it. */
  async send(): Promise<boolean> {
    const snapshot = this.#o.game.snapshot();
    if (snapshot.kind !== "ready") return false;
    const intent = proposalIntent(snapshot.state, this.#draft);
    if (intent === undefined) return false;
    this.#sending = true;
    this.#changed();
    try {
      await this.#o.game.submit(intent);
      this.#draft = CLOSED_DRAFT;
      return true;
    } catch (error) {
      console.error(error);
      this.#failure = ref("game.corrections.refused.generic");
      return false;
    } finally {
      this.#sending = false;
      this.#changed();
    }
  }

  // -- what the players do to a request or a dispute ---------------------------

  async #send(
    type: string,
    subject: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.#o.game.submit({
        type,
        payload: intentPayload(payload),
        subject,
      });
    } catch (error) {
      console.error(error);
    }
    this.#changed();
  }

  approve(correctionId: string): Promise<void> {
    return this.#send("ApproveCorrection", correctionId, { correctionId });
  }

  /** Also how the proposer withdraws. */
  reject(correctionId: string): Promise<void> {
    return this.#send("RejectCorrection", correctionId, { correctionId });
  }

  /** The host decides a request nobody on the other side answered. */
  async override(correctionId: string): Promise<void> {
    this.#setOverride(correctionId, { sending: true, refused: undefined });
    try {
      await this.#o.game.submit({
        type: "ForceCorrection",
        payload: { correctionId, confirmed: true },
        subject: correctionId,
      });
      this.#overrides.delete(correctionId);
    } catch (error) {
      console.error(error);
      this.#setOverride(correctionId, {
        sending: false,
        refused: error instanceof OfflineRefusal
          ? ref("error.offline.needs_connection")
          : error instanceof IntentRejectedError
          ? correctionRefusal(ruleOf(error).rule)
          : ref("game.corrections.refused.generic"),
      });
      return;
    }
    this.#changed();
  }

  /** Someone says the subject is wrong. A dispute decides nothing by itself. */
  openDispute(subject: DisputeSubject): Promise<void> {
    return this.#send(
      "OpenDispute",
      `dispute:${subject.kind}:${subject.id}`,
      { subject },
    );
  }

  withdrawDispute(disputeId: string): Promise<void> {
    return this.#send("WithdrawDispute", disputeId, { disputeId });
  }

  /** Drops an ask the server turned down. */
  async dismiss(requestId: string): Promise<void> {
    await this.#o.game.cancel(requestId);
    this.#changed();
  }

  #setOverride(id: string, status: OverrideStatus): void {
    this.#overrides = new Map(this.#overrides).set(id, status);
    this.#changed();
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
