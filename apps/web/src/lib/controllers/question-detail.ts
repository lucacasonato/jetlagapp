// The controller of one question's page (03 §2.9.4, §5.6, §9.4). For the
// hider it holds the answer sheet: the computed answer for review, the
// asserted and Trickster ways out, a photo, and the Veto and Randomize cards.
// For everyone else it holds the question card, the photo that arrives, and the
// seekers' part of a Randomize. It sends SendAnswer, PlayVeto, PlayRandomize,
// EnterRandomizeRoll and SubmitRandomizeRadius through the outbox, so an
// answer given without a connection waits there and the page says so. Views
// get the snapshot and callbacks, never this.
import { type Api, intentPayload, type OutboxRecord } from "@jetlag/client";
import {
  curseHooks,
  deadlineAt,
  type GeoFix,
  type GeoPort,
  getQuestion,
  isFixUsable,
  type QuestionDef,
  type QuestionPorts,
  type QuestionRecord,
  randomizePool,
  type RunRecord,
} from "@jetlag/rules";
import type {
  AnswerView,
  SeekerQuestion,
  SendFlags,
  TextContent,
} from "@jetlag/ui";
import type { MapPack } from "@jetlag/client";
import type {
  AnswerPanelView,
  PhotoAnswerView,
  PhotoDraftView,
  QuestionDetailView,
  RandomizeStepView,
} from "../../views/answer.ts";
import type { LocationView } from "../../views/questions.ts";
import { ref } from "../screens.ts";
import {
  answerOf,
  assertChoices,
  candidatesOf,
  computeFor,
  countCards,
  hiderViewOf,
  locationStateOf,
  playableCards,
  proposalOf,
  type Proposed,
  questionIn,
  queuedAnswerOf,
  sendingAnswer,
  serverProposalOf,
  tricksterOf,
} from "./answer-model.ts";
import {
  type DeviceFix,
  followLocation,
  type LocationEvent,
  type LocationSource,
} from "./ask-location.ts";
import type { GameController, GameReady } from "./game.ts";
import {
  createPhoto,
  type PreparedPhoto,
  preparePhoto,
  releasePhoto,
} from "./photo.ts";
import type { PhotoUploads } from "./photo-uploads.ts";
import {
  type RedactChange,
  RedactDraft,
  type RedactReminder,
} from "./redact.ts";
import { placeNameOf } from "./questions.ts";
import { answerText, reasonRef, refOf, seekerView } from "./questions-model.ts";
import type { MapSource } from "./stations.ts";
import {
  answeredExclusion,
  awaitScene,
  type LoadedScene,
  questionShapeOf,
  type SceneSource,
} from "./question-preview.ts";

export type DetailSnapshot =
  | { readonly kind: "loading" }
  /** The question is not in this run, or not in this viewer's streams. */
  | { readonly kind: "missing" }
  | { readonly kind: "ready"; readonly view: QuestionDetailView };

export interface DetailOptions {
  game: GameController;
  maps: MapSource;
  location: LocationSource | undefined;
  api: Pick<Api, "media">;
  photos: PhotoUploads;
  /** Whether the redactor's reminder was shown in a run. */
  reminder: RedactReminder;
  questionId: string;
  /** The game's map, for the question's shape. */
  scene?: SceneSource | undefined;
}

/** The sheet shows a send that settles in under this as "sending", not "queued". */
const QUIET_MS = 2000;
/** How often the device is asked where it is while an answer waits. */
const LOCATION_EVERY_MS = 10_000;
/** How often a photo that has not arrived yet is looked for. */
const MEDIA_EVERY_MS = 3000;
/** A held position this young is good enough to send with. */
const HELD_FIX_S = 15;

const DISTANCE_UNIT = {
  metric: { unit: "km", initial: 5, min: 1, max: 200, step: 1 },
  imperial: { unit: "mi", initial: 3, min: 1, max: 125, step: 1 },
} as const;

/** The map is not there yet, or cannot be read. */
const OPEN_GEO: GeoPort = {
  layerAvailable: () => true,
  hasFeature: () => false,
  pinsFarEnough: () => true,
  seekerSideFacts: () => ({}),
  seekersTransit: () => ({ onMovingTransit: false, routePattern: null }),
  computeAnswer: () => ({ status: "location_unavailable", reason: "missing" }),
};

const mapVersionLabel = (id: string): string =>
  id.replace(/^mv_/, "").slice(-6);

type Listener = () => void;

/** What is known of a photo from the server. */
interface MediaInfo {
  readonly download: string | undefined;
  readonly thumb: string | undefined;
}

type PhotoDraft =
  | { kind: "none" }
  | { kind: "preparing" }
  /** The redactor is open. `previous`: the picture made before it opened. */
  | {
    kind: "editing";
    edit: RedactDraft;
    confirmed: boolean;
    previous?: PreparedPhoto;
  }
  | {
    kind: "ready";
    photo: PreparedPhoto;
    edit: RedactDraft;
    confirmed: boolean;
  }
  | { kind: "failed"; reason: TextContent };

export class QuestionDetailController {
  readonly #o: DetailOptions;
  readonly #listeners = new Set<Listener>();
  #unwatchGame: (() => void) | undefined;
  #unwatchPhotos: (() => void) | undefined;
  #stopLocation: (() => void) | undefined;
  #locationTimer: ReturnType<typeof setInterval> | undefined;
  #mediaTimer: ReturnType<typeof setTimeout> | undefined;
  #snapshot: DetailSnapshot = { kind: "loading" };
  #pack: MapPack | undefined;
  #map: "loading" | "ready" | "unavailable" = "loading";
  #fix: DeviceFix | undefined;
  #locationFailure: "denied" | "unavailable" | undefined;
  #sending: { requestId: string | undefined; at: Temporal.Instant } | undefined;
  #notice: TextContent | undefined;
  #photo: PhotoDraft = { kind: "none" };
  /** A card on its way. */
  #cardPlay: { requestId: string | undefined } | undefined;
  #step: {
    sending: boolean;
    requestId: string | undefined;
    notice: TextContent | undefined;
    distance: number;
  } | undefined;
  readonly #media = new Map<string, MediaInfo>();
  #scene: LoadedScene | undefined;
  #stopScene: (() => void) | undefined;
  #shapeKey = "";
  #shapeValue: QuestionDetailView["map"];
  #stopped = false;

  constructor(options: DetailOptions) {
    this.#o = options;
  }

  snapshot(): DetailSnapshot {
    return this.#snapshot;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Follows the game and the uploads, and loads the map. */
  start(): void {
    this.#unwatchGame = this.#o.game.onChange(() => this.#recompute());
    this.#unwatchPhotos = this.#o.photos.onChange(() => this.#recompute());
    this.#stopScene = awaitScene(this.#o.scene, (scene) => {
      this.#scene = scene;
      this.#recompute();
    });
    this.#recompute();
    const wait = () => {
      const game = this.#o.game.snapshot();
      if (game.kind !== "ready") return false;
      void this.#loadMap(game.facts.mapVersionId);
      return true;
    };
    if (!wait()) {
      const stop = this.#o.game.onChange(() => {
        if (wait()) stop();
      });
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#unwatchGame?.();
    this.#unwatchPhotos?.();
    this.#stopScene?.();
    this.#stopLocation?.();
    clearInterval(this.#locationTimer);
    clearTimeout(this.#mediaTimer);
    this.#dropPhoto();
    this.#listeners.clear();
  }

  // -- the hider's answer -----------------------------------------------------

  /** Sends the answer the panel offers: computed, asserted or Trickster's. */
  async send(answer: AnswerView, flags: SendFlags): Promise<void> {
    const found = this.#found();
    if (found === undefined || this.#sending !== undefined) return;
    const { game, record, run } = found;
    const def = getQuestion(record.catalogId);
    this.#sending = { requestId: undefined, at: this.#o.game.now() };
    this.#notice = undefined;
    this.#recompute();
    const candidates = candidatesOf(record);
    const now = this.#o.game.now();
    // An asserted answer is given because there is no fix to send.
    const fix = flags.asserted === true
      ? undefined
      : await this.#freshFix(record.askedAt);
    if (this.#stopped) return;
    let payload: Record<string, unknown> | undefined;
    const common = { questionId: record.id, clientCreatedAt: now };
    if (flags.asserted === true) {
      const picked = answerOf(answer, candidates);
      if (picked !== undefined) {
        payload = {
          ...common,
          how: "asserted",
          answer: picked,
          serverAnchorFix: null,
        };
      }
    } else if (flags.tricksterOverride === true) {
      const picked = answerOf(answer, candidates);
      if (picked !== undefined) {
        payload = {
          ...common,
          how: "override",
          answer: picked,
          answerFix: fix === undefined ? null : plainFix(fix),
        };
      }
    } else if (fix !== undefined) {
      const local = this.#proposal(game, record, fix, def)?.answer;
      payload = {
        ...common,
        how: "computed",
        answerFix: plainFix(fix),
        ...(local === undefined ? {} : { clientAnswer: local }),
      };
    } else {
      this.#fail(ref("game.answer.notice.fix"));
      return;
    }
    if (payload === undefined) {
      this.#fail(ref("game.answer.notice.other"));
      return;
    }
    await this.#submitAnswer(run, record, payload);
  }

  /** "I cannot answer", for a photo question. */
  async cannotAnswer(): Promise<void> {
    const found = this.#found();
    if (found === undefined || this.#sending !== undefined) return;
    this.#sending = { requestId: undefined, at: this.#o.game.now() };
    this.#notice = undefined;
    this.#recompute();
    // TODO(SCR-11b): ask for the reason; the hider says which of the two it is.
    await this.#submitAnswer(found.run, found.record, {
      questionId: found.record.id,
      clientCreatedAt: this.#o.game.now(),
      how: "human",
      answer: { kind: "cannot_answer", reason: "subject_not_in_zone" },
    });
  }

  /** Asks the device for its position again. */
  refreshLocation(): void {
    this.#stopLocation?.();
    this.#stopLocation = undefined;
    this.#locationFailure = undefined;
    this.#fix = undefined;
    this.#recompute();
  }

  /** Sends what waits in the outbox now. */
  retryDelivery(): void {
    this.#o.game.retryNow();
  }

  // -- the hider's photo ------------------------------------------------------

  /**
   * The hider picked or took a picture. It opens in the redactor; nothing is
   * encoded or sent until the hider sends from there.
   */
  async pickPhoto(file: File): Promise<void> {
    this.#dropPhoto();
    this.#photo = { kind: "preparing" };
    this.#notice = undefined;
    this.#recompute();
    try {
      // Only a picture this browser can read opens in the editor.
      (await createImageBitmap(file)).close();
    } catch (error) {
      console.error(error);
      this.#photo = {
        kind: "failed",
        reason: ref("game.answer.photo.unreadable"),
      };
      this.#recompute();
      return;
    }
    if (this.#stopped) return;
    const run = this.#found()?.run.id;
    const edit = RedactDraft.open(
      file,
      this.#o.reminder,
      run === undefined ? undefined : `${this.#gameId()}:${run}`,
    );
    this.#photo = { kind: "editing", edit, confirmed: false };
    this.#recompute();
  }

  /** Opens the editor again on a picture that is ready, with its marks. */
  editPhoto(): void {
    const draft = this.#photo;
    if (draft.kind !== "ready" || this.#sending !== undefined) return;
    this.#photo = {
      kind: "editing",
      edit: draft.edit,
      confirmed: draft.confirmed,
      previous: draft.photo,
    };
    this.#recompute();
  }

  confirmPhoto(confirmed: boolean): void {
    if (this.#photo.kind !== "ready" && this.#photo.kind !== "editing") return;
    this.#photo = { ...this.#photo, confirmed };
    this.#recompute();
  }

  discardPhoto(): void {
    this.#dropPhoto();
    this.#photo = { kind: "none" };
    this.#recompute();
  }

  /** What the redactor's buttons and gestures change. */
  redact(change: RedactChange): void {
    const draft = this.#photo;
    if (draft.kind !== "editing" || draft.edit.busy) return;
    draft.edit.apply(change);
    this.#recompute();
  }

  /** Leaves the editor: back to the picture before it, or to none. */
  cancelRedact(): void {
    const draft = this.#photo;
    if (draft.kind !== "editing" || draft.edit.busy) return;
    if (draft.previous !== undefined) {
      this.#photo = {
        kind: "ready",
        photo: draft.previous,
        edit: draft.edit,
        confirmed: draft.confirmed,
      };
    } else {
      draft.edit.release();
      this.#photo = { kind: "none" };
    }
    this.#recompute();
  }

  /**
   * Burns the marks in (none for "Send as is"), re-encodes the picture and
   * sends it. If the send fails, the picture waits on the page with its
   * Send button.
   */
  async sendRedacted(options: { asIs: boolean }): Promise<void> {
    const draft = this.#photo;
    if (draft.kind !== "editing" || draft.edit.busy || !draft.confirmed) return;
    const { edit } = draft;
    edit.busy = true;
    this.#notice = undefined;
    this.#recompute();
    let photo: PreparedPhoto;
    try {
      photo = await preparePhoto(edit.file, {
        marks: options.asIs ? [] : edit.marks,
      });
    } catch (error) {
      console.error(error);
      edit.busy = false;
      this.#photo = {
        kind: "failed",
        reason: ref("game.answer.photo.unreadable"),
      };
      edit.release();
      if (draft.previous !== undefined) releasePhoto(draft.previous);
      this.#recompute();
      return;
    }
    edit.busy = false;
    if (draft.previous !== undefined) releasePhoto(draft.previous);
    if (options.asIs) edit.reset();
    if (this.#stopped) {
      releasePhoto(photo);
      edit.release();
      return;
    }
    this.#photo = { kind: "ready", photo, edit, confirmed: true };
    this.#recompute();
    await this.sendPhoto();
  }

  #gameId(): string {
    const game = this.#o.game.snapshot();
    return game.kind === "ready" ? game.model.gameId : "";
  }

  #dropPhoto(): void {
    const draft = this.#photo;
    if (draft.kind === "ready") {
      releasePhoto(draft.photo);
      draft.edit.release();
    } else if (draft.kind === "editing") {
      if (draft.previous !== undefined) releasePhoto(draft.previous);
      draft.edit.release();
    }
  }

  /** Commits the hash, sends the answer, then lets the picture go up. */
  async sendPhoto(): Promise<void> {
    const found = this.#found();
    const draft = this.#photo;
    if (
      found === undefined || draft.kind !== "ready" || !draft.confirmed ||
      this.#sending !== undefined
    ) return;
    this.#sending = { requestId: undefined, at: this.#o.game.now() };
    this.#notice = undefined;
    this.#recompute();
    let created;
    try {
      created = await createPhoto(
        this.#o.api,
        this.#o.game.snapshot().kind === "ready"
          ? (this.#o.game.snapshot() as GameReady).model.gameId
          : "",
        draft.photo,
      );
    } catch (error) {
      console.error(error);
      // The file is the server's only after this call: no connection, no answer.
      this.#fail(ref("game.answer.notice.photoOffline"));
      return;
    }
    if (this.#stopped) return;
    const sent = await this.#submitAnswer(found.run, found.record, {
      questionId: found.record.id,
      clientCreatedAt: this.#o.game.now(),
      how: "human",
      answer: { kind: "photo", mediaIds: [created.mediaId] },
    });
    if (sent) {
      // The upload outlives this page; it owns the picture now. The original
      // file goes.
      draft.edit.release();
      this.#photo = { kind: "none" };
      this.#o.photos.start(found.record.id, created, draft.photo);
    }
  }

  // -- the cards --------------------------------------------------------------

  /** Plays the Veto or Randomize card on this question. The view asked first. */
  async playCard(kind: "veto" | "randomize"): Promise<void> {
    const found = this.#found();
    if (found === undefined || this.#cardPlay !== undefined) return;
    const cards = playableCards(found.run);
    const card = kind === "veto" ? cards.veto : cards.randomize;
    if (card === undefined) return;
    this.#cardPlay = { requestId: undefined };
    this.#notice = undefined;
    this.#recompute();
    try {
      const record = await this.#o.game.submit({
        type: kind === "veto" ? "PlayVeto" : "PlayRandomize",
        payload: intentPayload(
          kind === "veto"
            ? { cardId: card.id, questionId: found.record.id }
            // The server pins the anchor's position.
            : { cardId: card.id, questionId: found.record.id, hiderFix: null },
        ),
        subject: found.record.id,
      });
      this.#cardPlay = { requestId: record.requestId };
    } catch (error) {
      console.error(error);
      this.#cardPlay = undefined;
      this.#notice = ref("game.answer.notice.other");
    }
    this.#recompute();
  }

  // -- the seekers' part of a Randomize ---------------------------------------

  setRadius(value: number): void {
    if (!Number.isFinite(value)) return;
    this.#step = { ...this.#stepState(), distance: value };
    this.#recompute();
  }

  /** The seekers rolled the die: the number it showed. */
  async sendRoll(roll: number): Promise<void> {
    await this.#sendStep("EnterRandomizeRoll", { roll });
  }

  async sendRadius(): Promise<void> {
    const game = this.#o.game.snapshot();
    if (game.kind !== "ready") return;
    const unit = DISTANCE_UNIT[game.facts.settings.units];
    await this.#sendStep("SubmitRandomizeRadius", {
      customRadius: { unit: unit.unit, value: this.#stepState().distance },
    });
  }

  // -- internals ---------------------------------------------------------------

  #stepState() {
    const game = this.#o.game.snapshot();
    const initial = game.kind === "ready"
      ? DISTANCE_UNIT[game.facts.settings.units].initial
      : 5;
    return this.#step ??
      {
        sending: false,
        requestId: undefined,
        notice: undefined,
        distance: initial,
      };
  }

  async #sendStep(type: string, payload: unknown): Promise<void> {
    const found = this.#found();
    if (found === undefined || this.#stepState().sending) return;
    this.#step = { ...this.#stepState(), sending: true, notice: undefined };
    this.#recompute();
    try {
      const record = await this.#o.game.submit({
        type,
        payload: intentPayload(payload),
        subject: found.record.id,
      });
      this.#step = { ...this.#stepState(), requestId: record.requestId };
    } catch (error) {
      console.error(error);
      this.#step = {
        ...this.#stepState(),
        sending: false,
        notice: ref("game.answer.notice.other"),
      };
    }
    this.#recompute();
  }

  #found():
    | { game: GameReady; record: QuestionRecord; run: RunRecord }
    | undefined {
    const game = this.#o.game.snapshot();
    if (game.kind !== "ready") return undefined;
    const found = questionIn(game.state, this.#o.questionId);
    return found === undefined ? undefined : { game, ...found };
  }

  async #submitAnswer(
    run: RunRecord,
    record: QuestionRecord,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    const game = this.#o.game.snapshot();
    const state = game.kind === "ready" ? game.state : undefined;
    const deadline = state === undefined
      ? undefined
      : deadlineAt(state, run, record) ?? undefined;
    try {
      const sent = await this.#o.game.submit({
        type: "SendAnswer",
        payload: intentPayload(payload),
        subject: record.id,
        ...(deadline === undefined ? {} : { deadline }),
      });
      if (this.#sending !== undefined) {
        this.#sending = { ...this.#sending, requestId: sent.requestId };
      }
      // TODO(SCR-12): the draw & keep picker opens when the answer earns cards.
      setTimeout(() => this.#recompute(), QUIET_MS + 100);
      this.#recompute();
      return true;
    } catch (error) {
      console.error(error);
      this.#fail(ref("game.answer.notice.other"));
      return false;
    }
  }

  #fail(notice: TextContent): void {
    this.#sending = undefined;
    this.#notice = notice;
    this.#recompute();
  }

  async #loadMap(versionId: string): Promise<void> {
    try {
      this.#pack = await this.#o.maps.pack(versionId);
      this.#map = "ready";
    } catch (error) {
      console.error(error);
      this.#map = "unavailable";
    }
    this.#recompute();
  }

  #geo(): GeoPort {
    const pack = this.#pack;
    if (pack === undefined) return OPEN_GEO;
    const game = this.#o.game;
    return pack.geoPort({
      seekers: () => [],
      now: () => game.now(),
      hiderStation: () => null,
    });
  }

  /**
   * A position to answer from: the held one while it is a few seconds old,
   * else one asked for now. It must be good by the rules and taken after the
   * question was asked.
   */
  async #freshFix(asked: Temporal.Instant): Promise<DeviceFix | undefined> {
    const now = () => this.#o.game.now();
    const good = (fix: DeviceFix | undefined): fix is DeviceFix =>
      fix !== undefined &&
      locationStateOf(fix, now(), asked) === "fresh";
    const held = this.#fix;
    if (good(held) && now().since(held.fixAt).total("second") < HELD_FIX_S) {
      return held;
    }
    const event = await this.#o.location?.current(0);
    if (event?.kind === "fix" && good(event.fix)) {
      this.#fix = event.fix;
      return event.fix;
    }
    return good(this.#fix) ? this.#fix : undefined;
  }

  #onLocation(event: LocationEvent): void {
    if (event.kind === "fix") {
      this.#fix = event.fix;
      this.#locationFailure = undefined;
    } else {
      this.#locationFailure = event.kind;
    }
    this.#recompute();
  }

  #locationView(now: Temporal.Instant): LocationView {
    if (this.#locationFailure !== undefined) {
      return { kind: this.#locationFailure };
    }
    const fix = this.#fix;
    if (fix === undefined) return { kind: "finding" };
    return {
      kind: "fix",
      accuracyM: fix.accuracyM,
      usable: isFixUsable(fix, now),
    };
  }

  /** The answer from this phone's position, when the map is here. */
  #proposal(
    game: GameReady,
    record: QuestionRecord,
    fix: DeviceFix,
    def: QuestionDef,
  ): Proposed | undefined {
    if (def.answerSource !== "computed" || this.#pack === undefined) {
      return undefined;
    }
    const now = this.#o.game.now();
    try {
      const result = computeFor(
        this.#geo(),
        record,
        game.facts.settings.units,
        plainFix(fix),
        now,
      );
      return result.status === "answer"
        ? proposalOf(
          result,
          plainFix(fix),
          mapVersionLabel(game.facts.mapVersionId),
          now,
          this.#nameOf(def),
        )
        : undefined;
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }

  #nameOf(def: QuestionDef): (featureId: string) => string | undefined {
    const pack = this.#pack;
    return (featureId) => placeNameOf(pack, def, featureId);
  }

  /** What became of the records the page is waiting on. */
  #resolve(): void {
    const settle = (id: string | undefined) => {
      if (id === undefined) return "waiting" as const;
      const record = this.#o.game.record(id);
      if (record === undefined || record.status === "delivered") {
        return "delivered" as const;
      }
      if (record.status === "rejected") {
        void this.#o.game.cancel(id);
        return reasonOf(record);
      }
      return "waiting" as const;
    };
    if (this.#sending?.requestId !== undefined) {
      const outcome = settle(this.#sending.requestId);
      if (outcome === "delivered") this.#sending = undefined;
      else if (outcome !== "waiting") {
        this.#sending = undefined;
        this.#notice = outcome;
      }
    }
    if (this.#cardPlay?.requestId !== undefined) {
      const outcome = settle(this.#cardPlay.requestId);
      if (outcome === "delivered") this.#cardPlay = undefined;
      else if (outcome !== "waiting") {
        this.#cardPlay = undefined;
        this.#notice = outcome;
      }
    }
    if (this.#step?.requestId !== undefined) {
      const outcome = settle(this.#step.requestId);
      if (outcome === "delivered") this.#step = undefined;
      else if (outcome !== "waiting") {
        this.#step = {
          ...this.#step,
          sending: false,
          requestId: undefined,
          notice: outcome,
        };
      }
    }
  }

  #recompute(): void {
    if (this.#stopped) return;
    const game = this.#o.game.snapshot();
    if (game.kind !== "ready") {
      this.#set({ kind: "loading" });
      return;
    }
    this.#resolve();
    const found = questionIn(game.state, this.#o.questionId);
    if (found === undefined) {
      this.#set({ kind: "missing" });
      return;
    }
    const { run, record } = found;
    const { state, facts } = game;
    const now = this.#o.game.now();
    const def = getQuestion(record.catalogId);
    const role = game.model.role;
    const mapVersion = mapVersionLabel(facts.mapVersionId);
    const nameOf = (id: string): string =>
      facts.members.find((m) => m.membershipId === id)?.displayName ?? "";
    const raw = seekerView(record, run, {
      state,
      now,
      nameOf,
      mapVersion,
      placeName: (d, featureId) => placeNameOf(this.#pack, d, featureId),
    });
    // The map's hash tells a player nothing: the card says "from the map".
    const base: SeekerQuestion = { ...raw, mapVersion: undefined };
    const open = record.status === "pending" || record.status === "overdue";
    const hider = role === "hider";
    const waitingSeekers = run.randomizePending?.questionId === record.id;
    const sending = hider ? sendingAnswer(game.records, record.id) : undefined;
    const answerQueued = sending !== undefined &&
      (sending.status === "queued" || sending.status === "sending");
    const card = hider ? hiderViewOf(base, record, answerQueued) : base;

    // The hider's position is followed while an answer can still be given.
    const answering = hider && open && !waitingSeekers;
    this.#followLocation(answering);

    const view: QuestionDetailView = {
      viewer: role,
      card,
      now,
      answer: answering
        ? this.#panel(game, run, record, def, now, sending, mapVersion)
        : undefined,
      photo: this.#photoView(record, hider),
      randomize: role === "seeker" && waitingSeekers
        ? this.#stepView(game, run)
        : undefined,
      randomizeWaiting: hider && waitingSeekers,
      receipt: hider && record.answer !== null
        ? { at: record.answer.receivedAt, late: record.answer.late }
        : undefined,
      replacementId: base.replacementId,
      map: this.#shape(record, facts.settings.units),
    };
    this.#watchMedia(record);
    this.#set({ kind: "ready", view });
  }

  /**
   * The question on the map, from its public record: where it was asked,
   * the radius or the pins, and the answer once it was sent.
   */
  #shape(
    record: QuestionRecord,
    units: GameReady["facts"]["settings"]["units"],
  ): QuestionDetailView["map"] {
    const scene = this.#scene;
    if (scene === undefined) return undefined;
    const answer = record.answer?.answer;
    const key = [
      record.id,
      JSON.stringify(answer ?? null),
      this.#pack === undefined ? "" : "map",
    ].join("|");
    if (key === this.#shapeKey) return this.#shapeValue;
    this.#shapeKey = key;
    const pins = record.thermometer;
    const shape = questionShapeOf({
      id: record.id,
      catalogId: record.catalogId,
      anchor: pins?.endFix ?? record.askLocation,
      start: pins?.startFix,
      customRadius: record.customRadius,
      answer,
    }, {
      border: scene.border,
      index: this.#pack?.geoMap.prepared.index,
      units,
    });
    this.#shapeValue = shape === undefined ? undefined : {
      scene: scene.scene,
      basemap: scene.basemap,
      askedAt: record.askedAt,
      description: shape.description,
      overlay: { ...shape.overlay, askedAt: record.askedAt },
      excluded: answeredExclusion(shape, scene.border),
      outcomes: [],
    };
    return this.#shapeValue;
  }

  #followLocation(needed: boolean): void {
    if (needed && this.#stopLocation === undefined) {
      const source = this.#o.location;
      this.#stopLocation = source === undefined
        ? undefined
        : followLocation(source, (e) => this.#onLocation(e));
      if (this.#o.location === undefined) this.#locationFailure = "unavailable";
      // A watch reports a change. The answer needs a position that is
      // fresh when it is sent, so the device is asked now and then.
      this.#locationTimer = setInterval(() => {
        void this.#o.location?.current(0).then((e) => {
          // A position that does not come is no news: the last one stands.
          if (!this.#stopped && e.kind === "fix") this.#onLocation(e);
        });
      }, LOCATION_EVERY_MS);
    } else if (!needed && this.#stopLocation !== undefined) {
      this.#stopLocation();
      this.#stopLocation = undefined;
      clearInterval(this.#locationTimer);
    }
  }

  #panel(
    game: GameReady,
    run: RunRecord,
    record: QuestionRecord,
    def: QuestionDef,
    now: Temporal.Instant,
    sending: OutboxRecord | undefined,
    mapVersion: string,
  ): AnswerPanelView {
    const fix = this.#fix;
    const location = locationStateOf(fix, now, record.askedAt);
    const isPhoto = def.answerSource === "human";
    const nameOf = this.#nameOf(def);
    const overdue = record.status === "overdue";

    // Local first: the answer from this phone's position. The server's
    // computation, kept in the hider's state, stands in until there is one.
    const local = fix !== undefined && location === "fresh"
      ? this.#proposal(game, record, fix, def)
      : undefined;
    const server = serverProposalOf(record, mapVersion, nameOf);
    const proposed = isPhoto ? undefined : local ?? server;
    const computing = !isPhoto && location === "fresh" &&
      local === undefined && server === undefined && this.#map === "loading";
    const finding = !isPhoto && fix === undefined &&
      this.#locationFailure === undefined;

    // A photo is a human answer whatever the position says.
    const mode: AnswerPanelView["mode"] = isPhoto
      ? "computed"
      : location !== "fresh"
      ? "asserted"
      : tricksterOf(game.state, record) !== undefined
      ? "trickster"
      : "computed";

    // The cards: only while the answer is in time (01 E-12).
    const pool = overdue ? [] : this.#pool(game, run, record);
    const held = countCards(run);
    const hand = {
      veto: overdue ? 0 : held.veto,
      randomize: pool.length > 0 ? held.randomize : 0,
    };

    const queued = sending !== undefined &&
      (sending.status === "queued" || sending.status === "sending");
    const quiet = queued && sending !== undefined &&
      now.since(Temporal.Instant.from(sending.createdAt)).total("millisecond") <
        QUIET_MS;
    const status: AnswerPanelView["status"] = queued && !quiet
      ? "queued"
      : this.#sending !== undefined || quiet
      ? "submitting"
      : computing || finding
      ? "computing"
      : "ready";

    const shown = proposed?.view;
    return {
      mode,
      question: refOf(def, record.customRadius),
      proposal: shown === undefined ? undefined : {
        answer: shown.answer,
        label: answerText(shown.answer),
        accuracyM: shown.fix.accuracyM,
        borderline: shown.borderline,
      },
      reason: mode === "asserted"
        ? location === "stale" ? "stale" : "missing"
        : undefined,
      status,
      trickster: mode === "trickster"
        ? tricksterOf(game.state, record)
        : undefined,
      choices: assertChoices(def.category, candidatesOf(record)).map((
        answer,
      ) => ({ answer, label: answerText(answer) })),
      hand,
      notice: this.#notice,
      queuedAnswer: sending === undefined ? undefined : textOfQueued(
        queuedAnswerOf(sending, nameOf) ?? proposed?.view.answer,
      ),
      photo: isPhoto ? this.#photoPanel(def) : undefined,
      location: this.#locationView(now),
      overdue,
    };
  }

  #pool(
    game: GameReady,
    run: RunRecord,
    record: QuestionRecord,
  ): readonly string[] {
    const ports: QuestionPorts = { geo: this.#geo(), hooks: curseHooks() };
    try {
      return randomizePool(game.state, run, record, ports);
    } catch {
      return [];
    }
  }

  #photoPanel(def: QuestionDef): NonNullable<AnswerPanelView["photo"]> {
    const draft = this.#photo;
    const view: PhotoDraftView = draft.kind === "ready"
      ? { kind: "ready", previewUrl: draft.photo.previewUrl }
      : draft.kind === "failed"
      ? { kind: "failed", reason: draft.reason }
      : draft.kind === "editing"
      ? { kind: "preparing" }
      : { kind: draft.kind };
    return {
      draft: view,
      requirement: { key: `question.${def.id}.clarification` },
      confirmed: (draft.kind === "ready" || draft.kind === "editing") &&
        draft.confirmed,
      editor: draft.kind === "editing"
        ? draft.edit.view(this.#sending !== undefined)
        : undefined,
    };
  }

  #stepView(game: GameReady, run: RunRecord): RandomizeStepView | undefined {
    const pending = run.randomizePending;
    if (pending === null) return undefined;
    const step = this.#stepState();
    if (pending.stage === "roll") {
      return {
        kind: "roll",
        faces: pending.pool.length,
        sending: step.sending,
        notice: step.notice,
      };
    }
    const unit = DISTANCE_UNIT[game.facts.settings.units];
    return {
      kind: "radius",
      distance: {
        value: step.distance,
        unit: unit.unit,
        min: unit.min,
        max: unit.max,
        step: unit.step,
      },
      sending: step.sending,
      notice: step.notice,
    };
  }

  /** A photo answer: what the server has of it, and the hider's own upload. */
  #photoView(
    record: QuestionRecord,
    hider: boolean,
  ): PhotoAnswerView | undefined {
    const sent = record.answer?.answer;
    if (sent?.kind !== "photo") return undefined;
    const id = sent.mediaIds[0];
    if (id === undefined) return { kind: "unavailable" };
    const upload = hider ? this.#o.photos.state(record.id) : undefined;
    const previewUrl = hider ? this.#o.photos.previewUrl(record.id) : undefined;
    if (upload?.kind === "uploading") {
      return { kind: "uploading", percent: upload.percent, previewUrl };
    }
    if (upload?.kind === "retrying") return { kind: "retrying", previewUrl };
    const info = this.#media.get(id);
    if (info?.download !== undefined) {
      return {
        kind: "ready",
        id,
        src: info.download,
        alt: ref("game.answer.photo.alt"),
      };
    }
    return info?.thumb === undefined
      ? { kind: "arriving" }
      : { kind: "arriving", previewSrc: info.thumb };
  }

  /** Looks for a photo answer until its file is there. */
  #watchMedia(record: QuestionRecord): void {
    const sent = record.answer?.answer;
    if (sent?.kind !== "photo") return;
    const id = sent.mediaIds[0];
    if (id === undefined || this.#media.get(id)?.download !== undefined) return;
    if (this.#mediaTimer !== undefined) return;
    this.#mediaTimer = setTimeout(() => {
      this.#mediaTimer = undefined;
      void this.#loadMedia(id);
    }, this.#media.has(id) ? MEDIA_EVERY_MS : 0);
  }

  async #loadMedia(id: string): Promise<void> {
    try {
      const view = await this.#o.api.media.get({ id });
      this.#media.set(id, {
        download: view.download?.url,
        thumb: view.thumb?.url,
      });
    } catch {
      // Not committed yet, or no connection: the next round asks again.
      if (!this.#media.has(id)) {
        this.#media.set(id, { download: undefined, thumb: undefined });
      }
    }
    this.#recompute();
  }

  #set(snapshot: DetailSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of [...this.#listeners]) listener();
  }
}

function plainFix(fix: DeviceFix): GeoFix {
  return {
    lat: fix.lat,
    lon: fix.lon,
    accuracyM: fix.accuracyM,
    fixAt: fix.fixAt,
  };
}

function textOfQueued(answer: AnswerView | undefined): TextContent | undefined {
  return answer === undefined ? undefined : answerText(answer);
}

function reasonOf(record: OutboxRecord): TextContent {
  const rule = record.problem?.params["rule"];
  return typeof rule === "string"
    ? answerReason(rule)
    : ref("game.answer.notice.other");
}

/** The words for a refusal of an answer, or of a card. */
function answerReason(rule: string): TextContent {
  switch (rule) {
    case "error.answer_fix_unusable":
    case "error.answer_fix_before_ask":
      return ref("game.answer.notice.fix");
    case "error.fresh_location_available":
      return ref("game.answer.notice.freshLocation");
    case "error.already_answered":
      return ref("game.answer.notice.answered");
    case "error.response_window_closed":
    case "error.question_not_open":
      return ref("game.answer.notice.closed");
    case "error.randomize_pool_empty":
      return ref("game.answer.notice.poolEmpty");
    case "error.answer_file_unavailable":
      return ref("game.answer.notice.file");
    default:
      return reasonRef({ code: rule });
  }
}
