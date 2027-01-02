// The curse desk of the open game (V2-17): what the hider is doing in the cast
// sheet and what the seekers and the hider do to a curse that is cast. It owns
// the sheet's choices and the evidence uploads, builds each intent and sends
// it through the game controller's outbox, and says what became of it. Views
// get the snapshot and call these methods; they never see the outbox.
//
// Casting is online only (01 §8.6): the server judges the conditions against
// everyone's position, so a cast is sent and answered at once, and a refusal
// leaves the choices as they were. Clearing, reporting and the hider's verdict
// are queued intents with the curse as subject, so a screen shows them as not
// delivered until the events come.
import {
  ApiProblemError,
  type IntentInput,
  IntentRejectedError,
  OfflineRefusal,
  type OutboxRecord,
  type SyncState,
} from "@jetlag/client";
import type { MsgRef } from "@jetlag/i18n";
import type { EvidenceItem, EvidenceSource } from "@jetlag/ui";
import { ref } from "../screens.ts";
import {
  type CastModel,
  type CastOptionView,
  type CursesModel,
  deriveCast,
  deriveCurses,
} from "./curse-model.ts";
import { type EvidenceBridge, EvidenceUploads } from "./evidence-uploads.ts";
import type { GameController } from "./game.ts";
import type { MediaService } from "./media-service.ts";

// -- what became of an intent --------------------------------------------------

/** The rule a refusal names, or the problem's own code. */
export function ruleOf(error: unknown): { rule: string; condition?: string } {
  // A cast is sent at once, so the server's answer can come as a problem.
  if (
    error instanceof IntentRejectedError || error instanceof ApiProblemError
  ) {
    const params = error.problem.params;
    const rule = params["rule"];
    const condition = params["condition"];
    return {
      rule: typeof rule === "string" ? rule : error.problem.code,
      ...(typeof condition === "string" ? { condition } : {}),
    };
  }
  return { rule: "unknown" };
}

/** The words for a refusal of the curse rules. One without words gets the plain ones. */
export function curseRefusal(rule: string, params?: MsgRef["params"]): MsgRef {
  switch (rule) {
    case "error.curse_lock_held":
      return ref("game.cast.refused.lock");
    case "error.curse_condition_failed":
      return ref("game.cast.refused.condition", params);
    case "error.curse_condition_assertion_required":
      return ref("game.cast.refused.assert", params);
    case "error.curse_condition_input_missing":
      return ref("game.cast.refused.input", params);
    case "error.hider_location_required":
      return ref("game.cast.refused.location");
    case "error.curse_not_in_end_game":
      return ref("game.cast.refused.endGame");
    case "error.curse_min_seekers":
      return ref("game.cast.refused.minSeekers", params);
    case "error.curse_cast_in_progress":
      return ref("game.cast.refused.inProgress");
    case "error.curse_cost_not_started":
      return ref("game.cast.refused.notStarted");
    case "error.curse_discard_required":
    case "error.curse_discard_invalid":
    case "error.curse_discard_ineligible":
    case "error.curse_discard_count":
    case "error.curse_discard_minutes":
    case "error.curse_discard_me_invalid":
      return ref("game.cast.refused.discard");
    case "error.curse_evidence_required":
    case "error.answer_file_unavailable":
      return ref("game.cast.refused.evidence");
    case "error.curse_record_missing":
    case "error.curse_record_exceeds_timer":
      return ref("game.cast.refused.record");
    case "error.curse_country_required":
      return ref("game.cast.refused.country");
    case "error.curse_ban_count":
    case "error.curse_ban_categories":
    case "error.curse_ban_unknown_question":
    case "error.curse_ban_pending":
      return ref("game.cast.refused.ban");
    case "error.curse_home_address_required":
      return ref("game.cast.refused.address");
    case "error.curse_secret_required":
    case "error.unknown_question":
      return ref("game.cast.refused.secret");
    case "error.curse_member_required":
      return ref("game.cast.refused.member");
    case "error.game_paused":
      return ref("game.hand.reason.paused");
    default:
      return ref("game.cast.refused.generic");
  }
}

/** The words for a refusal of something done to a cast curse. */
export function handlingRefusal(rule: string): MsgRef {
  switch (rule) {
    case "error.curse_cooldown_active":
      return ref("game.curse.refused.cooldown");
    case "error.curse_evidence_required":
    case "error.answer_file_unavailable":
      return ref("game.curse.refused.evidence");
    case "error.curse_dwell_not_met":
      return ref("game.curse.refused.dwell");
    case "error.curse_frozen":
      return ref("game.curse.refused.frozen");
    case "error.long_shot_resolved":
    case "error.curse_claim_open":
    case "error.curse_gate_cleared":
    case "error.no_open_clear_claim":
    case "error.unknown_curse":
      return ref("game.curse.refused.settled");
    case "error.curse_hangman_final_wait":
      return ref("game.curse.blocked.finalWait");
    case "error.curse_roll_reroll":
      return ref("game.curse.refused.reroll");
    case "error.game_paused":
      return ref("game.hand.reason.paused");
    default:
      return ref("game.curse.refused.generic");
  }
}

/** What the seekers' and the hider's actions on a curse are doing. */
export interface CurseActionStatus {
  /** Intent types still on their way. */
  readonly pending: readonly string[];
  /** The last one the server turned down, in words. */
  readonly refused: MsgRef | undefined;
}

const NONE: CurseActionStatus = { pending: [], refused: undefined };

const waiting = (r: OutboxRecord) =>
  r.status === "queued" || r.status === "sending" || r.status === "courier";

const CURSE_TYPES: ReadonlySet<string> = new Set([
  "ClaimCurseClear",
  "StartCurseDwell",
  "ConfirmCurseClear",
  "DisputeCurseClear",
  "StartCurseCooldown",
  "SatisfyCurseConstraint",
  "ReportWatchFailure",
  "LogHangmanResult",
  "SetSpottyMapping",
  "RollSpottyCategory",
  "CompleteForcedAction",
  "PredictQuestion",
  "GuessLongShotStation",
  "ReorderTop",
  "SearchPick",
]);

/** The subject of the deck operations (Prophet, Empty Mind): no curse of their own. */
export const DECK_SUBJECT = "deck";

/** The records of a curse's actions, as the page shows them. */
export function actionStatusOf(
  records: readonly OutboxRecord[],
  curseId: string,
): CurseActionStatus {
  const mine = records.filter((r) =>
    CURSE_TYPES.has(r.type) && r.subject === curseId
  );
  if (mine.length === 0) return NONE;
  const last = mine.at(-1)!;
  return {
    pending: mine.filter(waiting).map((r) => r.type),
    refused: last.status === "rejected"
      ? handlingRefusal(
        typeof last.problem?.params["rule"] === "string"
          ? last.problem.params["rule"]
          : (last.problem?.code ?? ""),
      )
      : undefined,
  };
}

// -- the cast sheet --------------------------------------------------------------

/** A refusal of the cast, for the sheet. */
export interface CastFailure {
  readonly text: MsgRef;
  /** The server wants this condition asserted (stale or missing locations). */
  readonly assert: string | undefined;
  /** The condition did not hold: nothing was spent. */
  readonly failed: string | undefined;
}

export interface CastFlowState {
  readonly open: boolean;
  readonly step: number;
  readonly chosen: string | undefined;
  readonly discarded: readonly string[];
  readonly caption: string;
  /** The cost die: the app rolls it at the cast, or a player's own. */
  readonly dice: {
    readonly mode: "app" | "physical" | undefined;
    readonly face: number | null;
  };
  readonly record: string | number | null;
  readonly country: string;
  readonly banned: readonly string[];
  readonly destination: string | undefined;
  readonly pattern: number | undefined;
  /** Gilded Inquiry: the question picked in secret. */
  readonly secret: string | undefined;
  /** Passenger Princess: the seeker picked. */
  readonly member: string | undefined;
  readonly homeAddress: string;
  /** The conditions the hider asserted. */
  readonly assertions: readonly string[];
  /** The conditions the server asked the hider to assert (stale or missing positions). */
  readonly asserting: readonly string[];
  readonly sending: boolean;
  readonly failure: CastFailure | undefined;
  readonly offline: boolean;
}

const CLOSED: CastFlowState = {
  open: false,
  step: 0,
  chosen: undefined,
  discarded: [],
  caption: "",
  dice: { mode: undefined, face: null },
  record: null,
  country: "",
  banned: [],
  destination: undefined,
  pattern: undefined,
  secret: undefined,
  member: undefined,
  homeAddress: "",
  assertions: [],
  asserting: [],
  sending: false,
  failure: undefined,
  offline: false,
};

export const CAST_SCOPE = "cast";
export const clearScope = (curseId: string): string => `clear:${curseId}`;

export interface CurseDeskOptions {
  game: GameController;
  bridge: EvidenceBridge;
  media: MediaService;
  connectivity: {
    state(): SyncState;
    onChange(listener: (state: SyncState) => void): () => void;
  };
}

type Listener = () => void;

export class CurseDesk {
  readonly #o: CurseDeskOptions;
  readonly #listeners = new Set<Listener>();
  readonly #stops: (() => void)[] = [];
  readonly uploads: EvidenceUploads;
  #flow: CastFlowState = CLOSED;
  #notice: MsgRef | undefined;
  /** The card of a cast that was sent, to say what came of it. */
  #sent: { cardId: string; defId: string } | undefined;

  constructor(options: CurseDeskOptions) {
    this.#o = options;
    this.uploads = new EvidenceUploads({
      gameId: options.game.gameId,
      bridge: options.bridge,
      media: options.media,
    });
    this.#stops.push(
      this.uploads.onChange(() => this.#changed()),
      options.game.onChange(() => this.#follow()),
      options.connectivity.onChange(() => this.#changed()),
    );
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  stop(): void {
    for (const stop of this.#stops) stop();
    this.uploads.stop();
    this.#listeners.clear();
  }

  // -- reading --------------------------------------------------------------

  #ready() {
    const snapshot = this.#o.game.snapshot();
    return snapshot.kind === "ready" ? snapshot : undefined;
  }

  /** The curses of the run as they are now. */
  curses(): CursesModel | undefined {
    const ready = this.#ready();
    if (ready === undefined) return undefined;
    return deriveCurses(ready.state, {
      size: ready.facts.settings.size,
      now: this.#o.game.now(),
    });
  }

  /** The curses of the hand and whether each can be cast. Hider only. */
  castModel(): CastModel | undefined {
    const ready = this.#ready();
    if (ready === undefined || ready.model.role !== "hider") return undefined;
    return deriveCast(ready.state, {
      size: ready.facts.settings.size,
      clock: ready.model.clock,
    });
  }

  /** What the actions on a curse are doing. */
  statusOf(curseId: string): CurseActionStatus {
    const ready = this.#ready();
    return ready === undefined ? NONE : actionStatusOf(ready.records, curseId);
  }

  /** A line about the last cast, until the hider has read it. */
  get notice(): MsgRef | undefined {
    return this.#notice;
  }

  dismissNotice(): void {
    this.#notice = undefined;
    this.#changed();
  }

  /** The sheet's state, with the connection as it is now. */
  flow(): CastFlowState {
    return {
      ...this.#flow,
      offline: this.#o.connectivity.state().kind === "offline",
    };
  }

  /** The files of the cost, as the evidence component shows them. */
  castEvidence(): readonly EvidenceItem[] {
    return this.uploads.items(CAST_SCOPE);
  }

  #option(): CastOptionView | undefined {
    return this.castModel()?.options.find((o) =>
      o.card.id === this.#flow.chosen
    );
  }

  // -- the sheet ------------------------------------------------------------

  /** Opens the sheet, on the curse of a card if one is named. */
  openCast(cardId?: string, resume = false): void {
    // A cast that was just sent is waiting for its events, not for the sheet.
    if (resume && this.#sent !== undefined) return;
    const model = this.castModel();
    // A cost that was started belongs to its card.
    const started = model?.casting;
    const pick = started ?? cardId;
    this.#flow = { ...CLOSED, open: true };
    if (pick !== undefined) this.#choose(pick);
    this.#notice = undefined;
    const ready = this.#ready();
    if (
      ready !== undefined && this.#option()?.plan.params.includes("destination")
    ) {
      this.#o.game.loadStations();
    }
    this.#changed();
  }

  closeCast(): void {
    if (!this.#flow.open) return;
    this.uploads.clear(CAST_SCOPE);
    this.#flow = CLOSED;
    this.#changed();
  }

  #choose(cardId: string): void {
    const option = this.castModel()?.options.find((o) => o.card.id === cardId);
    if (option === undefined || !option.castable.ok) return;
    this.uploads.clear(CAST_SCOPE);
    this.#flow = {
      ...CLOSED,
      open: true,
      chosen: cardId,
      // A cost that is running has gone past the choice.
      step: option.plan.started ? 1 : 0,
    };
    if (option.plan.params.includes("destination")) this.#o.game.loadStations();
  }

  choose(cardId: string | undefined): void {
    if (cardId === undefined || cardId === this.#flow.chosen) return;
    this.#choose(cardId);
    this.#changed();
  }

  set(patch: Partial<Omit<CastFlowState, "open" | "offline">>): void {
    this.#flow = { ...this.#flow, ...patch, failure: undefined };
    this.#changed();
  }

  /** Asserts, or takes back, a condition the hider vouches for. */
  assert(id: string, on: boolean): void {
    const rest = this.#flow.assertions.filter((a) => a !== id);
    this.set({ assertions: on ? [...rest, id] : rest });
  }

  pickEvidence(source: EvidenceSource): void {
    void this.uploads.pick(CAST_SCOPE, source);
  }

  // -- the cost ---------------------------------------------------------------

  /** Starts a timed cost (Labyrinth, Cairn): its clock runs from here. */
  async startCost(): Promise<void> {
    const option = this.#option();
    if (option === undefined || this.#flow.sending) return;
    this.#flow = { ...this.#flow, sending: true, failure: undefined };
    this.#changed();
    try {
      await this.#o.game.submit({
        type: "StartCurseCost",
        payload: { cardId: option.card.id },
        subject: option.card.id,
      });
    } catch (error) {
      this.#refused(error);
      return;
    }
    this.#flow = { ...this.#flow, sending: false };
    this.#changed();
  }

  /** Gives up a started cost, when the rules allow it. */
  async abandonCost(): Promise<void> {
    const ready = this.#ready();
    const castId = ready === undefined
      ? undefined
      : ready.state.runs.at(-1)?.curses.casting?.castId;
    if (castId === undefined) return;
    try {
      await this.#o.game.submit({
        type: "AbandonCurseCost",
        payload: { castId },
        subject: castId,
      });
    } catch (error) {
      this.#refused(error);
      return;
    }
    this.closeCast();
  }

  /** Sends the cast. The server judges it; a refusal keeps the choices. */
  async cast(): Promise<boolean> {
    const option = this.#option();
    if (option === undefined || this.#flow.sending) return false;
    const payload = this.#payload(option);
    if (payload === undefined) return false;
    this.#flow = { ...this.#flow, sending: true, failure: undefined };
    this.#changed();
    try {
      await this.#o.game.submit({
        type: "CastCurse",
        payload,
        subject: option.card.id,
      });
    } catch (error) {
      this.#refused(error);
      return false;
    }
    this.#sent = { cardId: option.card.id, defId: option.plan.defId };
    this.uploads.release(CAST_SCOPE);
    this.#flow = CLOSED;
    this.#follow();
    this.#changed();
    return true;
  }

  #payload(option: CastOptionView): IntentInput["payload"] | undefined {
    const f = this.#flow;
    const plan = option.plan;
    const evidence = this.uploads.ready(CAST_SCOPE);
    if (plan.physical !== undefined && plan.physical.evidence.length > 0) {
      if (evidence === undefined || evidence.length === 0) return undefined;
    }
    const params: Record<string, unknown> = {};
    if (plan.params.includes("country")) params["country"] = f.country.trim();
    if (plan.params.includes("banned")) params["banned"] = [...f.banned];
    if (plan.params.includes("destination") && f.destination !== undefined) {
      const ready = this.#ready();
      const station = ready?.stations.kind === "ready"
        ? ready.stations.list.find((s) => s.id === f.destination)
        : undefined;
      if (station !== undefined) {
        params["destination"] = { lat: station.lat, lon: station.lon };
      }
    }
    if (plan.params.includes("pattern") && f.pattern !== undefined) {
      params["pattern"] = f.pattern;
    }
    if (plan.params.includes("member") && f.member !== undefined) {
      params["member"] = f.member;
    }
    const assertions = [
      ...plan.conditions.filter((c) => c.level === "asserted").map((c) => c.id),
      ...f.assertions.filter((id) => f.asserting.includes(id)),
    ];
    const payload: Record<string, unknown> = {
      cardId: option.card.id,
      ...(plan.discard === undefined || plan.discardsHand ? {} : {
        discard: f.discarded.length === 1 &&
            f.discarded[0] === plan.discard.discardMe
          ? { discardMe: f.discarded[0] }
          : { cardIds: [...f.discarded] },
      }),
      ...(plan.dice === undefined || f.dice.mode !== "physical" ||
          f.dice.face === null
        ? {}
        : { diceRoll: f.dice.face }),
      ...(evidence === undefined || evidence.length === 0 ? {} : {
        evidence: [
          ...evidence.map((e) => ({ kind: e.kind, ref: e.mediaId })),
          ...(f.caption.trim() === ""
            ? []
            : [{ kind: "text", ref: f.caption.trim() }]),
        ],
      }),
      ...(plan.physical?.record === undefined || f.record === null
        ? {}
        : { record: f.record }),
      ...(plan.homeAddress ? { homeAddress: f.homeAddress.trim() } : {}),
      ...(plan.params.includes("secret") && f.secret !== undefined
        ? { secret: f.secret }
        : {}),
      ...(assertions.length === 0 ? {} : { assertions }),
      ...(Object.keys(params).length === 0 ? {} : { params }),
    };
    return payload as IntentInput["payload"];
  }

  #refused(error: unknown): void {
    if (error instanceof OfflineRefusal) {
      this.#flow = {
        ...this.#flow,
        sending: false,
        failure: {
          text: ref(error.messageKey),
          assert: undefined,
          failed: undefined,
        },
      };
      this.#changed();
      return;
    }
    const { rule, condition } = ruleOf(error);
    // The label of the condition, with the limits of the card for this game.
    const named = condition === undefined
      ? undefined
      : this.#option()?.plan.conditions.find((c) => c.id === condition)
        ?.label ?? ref(`condition.${condition}.label`);
    const params = named === undefined ? undefined : { condition: named };
    const asked = rule === "error.curse_condition_assertion_required" &&
        condition !== undefined && !this.#flow.asserting.includes(condition)
      ? [...this.#flow.asserting, condition]
      : this.#flow.asserting;
    this.#flow = {
      ...this.#flow,
      asserting: asked,
      sending: false,
      failure: {
        text: curseRefusal(rule, params),
        assert: rule === "error.curse_condition_assertion_required"
          ? condition
          : undefined,
        failed: rule === "error.curse_condition_failed" ? condition : undefined,
      },
    };
    this.#changed();
  }

  /** The cast left the hand: say whether it became a curse or fizzled. */
  #follow(): void {
    const sent = this.#sent;
    const ready = this.#ready();
    if (sent === undefined || ready === undefined) return;
    const run = ready.state.runs.at(-1);
    if (run === undefined) return;
    if (run.deck.hand.some((c) => c.id === sent.cardId)) return;
    // The events of one cast arrive one after the other: the card leaves the
    // hand before the curse shows, so wait for the word of either.
    const cast = run.curses.instances.some((c) => c.cardId === sent.cardId);
    const fizzled = this.#o.game.items().some((item) =>
      item.type === "CurseFizzled" &&
      (item.data as { cardId?: string } | null)?.cardId === sent.cardId
    );
    if (!cast && !fizzled) return;
    this.#sent = undefined;
    const name = ref(`card.${sent.defId}.name`);
    this.#notice = cast
      ? ref("game.cast.notice.cast", { name })
      : ref("game.cast.notice.fizzled", { name });
    this.#changed();
  }

  // -- what seekers and the hider do to a curse ------------------------------

  async #send(
    type: string,
    curseId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.#o.game.submit({
        type,
        payload: { curseId, ...payload },
        subject: curseId,
      });
    } catch (error) {
      console.error(error);
    }
    this.#changed();
  }

  /** The seekers say the curse is done, with the evidence they have sent. */
  async claim(curseId: string, caption = ""): Promise<boolean> {
    const scope = clearScope(curseId);
    const media = this.uploads.ready(scope);
    if (media === undefined) return false;
    const evidence = [
      ...media.map((e) => ({ kind: e.kind, ref: e.mediaId })),
      ...(caption.trim() === "" ? [] : [{ kind: "text", ref: caption.trim() }]),
    ];
    await this.#send("ClaimCurseClear", curseId, { evidence });
    this.uploads.release(scope);
    return true;
  }

  startDwell(curseId: string): Promise<void> {
    return this.#send("StartCurseDwell", curseId, {});
  }

  confirm(curseId: string): Promise<void> {
    return this.#send("ConfirmCurseClear", curseId, {});
  }

  dispute(curseId: string): Promise<void> {
    return this.#send("DisputeCurseClear", curseId, {});
  }

  /** A doorway of the Jammed Door the seekers could not pass: its wait starts. */
  startDoorway(curseId: string, name: string): Promise<void> {
    return this.#send("StartCurseCooldown", curseId, {
      key: `doorway:${name.trim()}`,
    });
  }

  /** Soothsayer: the question the hider expects next, in secret. */
  predict(curseId: string, catalogId: string): Promise<void> {
    return this.#send("PredictQuestion", curseId, { catalogId });
  }

  /** Long Shot: the station the seekers name. */
  guessLongShot(curseId: string, stationId: string): Promise<void> {
    return this.#send("GuessLongShotStation", curseId, { stationId });
  }

  /** Prophet: the top cards of the draw pile in the order the hider chose. */
  reorderTop(order: readonly string[]): Promise<void> {
    return this.#sendDeck("ReorderTop", { order: [...order] });
  }

  /** Empty Mind: the cards the hider picked from the draw pile. */
  searchPick(cardIds: readonly string[]): Promise<void> {
    return this.#sendDeck("SearchPick", { cardIds: [...cardIds] });
  }

  /** What the deck operations are doing. */
  deckStatus(): CurseActionStatus {
    return this.statusOf(DECK_SUBJECT);
  }

  async #sendDeck(
    type: string,
    payload: IntentInput["payload"],
  ): Promise<void> {
    try {
      await this.#o.game.submit({ type, payload, subject: DECK_SUBJECT });
    } catch (error) {
      console.error(error);
    }
    this.#changed();
  }

  /** The seekers meet the constraint of their next question. */
  async satisfy(
    curseId: string,
    category?: string,
    caption = "",
  ): Promise<boolean> {
    const scope = clearScope(curseId);
    const media = this.uploads.ready(scope);
    if (media === undefined) return false;
    const evidence = [
      ...media.map((e) => ({ kind: e.kind, ref: e.mediaId })),
      ...(caption.trim() === "" || media.length === 0
        ? []
        : [{ kind: "text", ref: caption.trim() }]),
    ];
    await this.#send("SatisfyCurseConstraint", curseId, {
      ...(evidence.length === 0 ? {} : { evidence }),
      ...(category === undefined ? {} : { category }),
    });
    this.uploads.release(scope);
    return true;
  }

  reportWatch(curseId: string): Promise<void> {
    return this.#send("ReportWatchFailure", curseId, {});
  }

  logHangman(
    curseId: string,
    result: "seekers_lost" | "hider_missed_reply",
  ): Promise<void> {
    return this.#send("LogHangmanResult", curseId, { result });
  }

  setMapping(curseId: string, categories: readonly string[]): Promise<void> {
    return this.#send("SetSpottyMapping", curseId, {
      categories: [...categories],
    });
  }

  /** A roll of Spotty Memory: a physical face, or none for the app's own. */
  rollSpotty(curseId: string, face?: number): Promise<void> {
    return this.#send(
      "RollSpottyCategory",
      curseId,
      face === undefined ? {} : { face },
    );
  }

  completeForced(curseId: string): Promise<void> {
    return this.#send("CompleteForcedAction", curseId, {});
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
