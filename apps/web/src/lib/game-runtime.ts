// Makes a game controller reactive and shares it with the screens of the game
// shell. The snapshot is replaced as a whole on every change. Screens read
// `snapshot` and call the controller's actions; views get neither.
//
// The snapshot is read straight from the controller and only the "it changed"
// signal is reactive. A store that set its value when first read would change
// state while a template or a derived value is being computed, which Svelte
// refuses (`state_unsafe_mutation`), and the shell would fail to render.
import { getContext, setContext } from "svelte";
import { createSubscriber } from "svelte/reactivity";
import type {
  AnnotationController,
  AnnotationsSnapshot,
} from "./controllers/annotations.ts";
import type { CorrectionDesk } from "./controllers/correction-desk.ts";
import type { CurseDesk } from "./controllers/curse-desk.ts";
import type { FeedController } from "./controllers/feed.ts";
import type { GameMapController } from "./controllers/game-map.ts";
import type { GameController, GameSnapshot } from "./controllers/game.ts";
import type { GameMapSnapshot } from "../views/game-map.ts";
import type { MapLayerId } from "@jetlag/map";
import { HandUi, type HandUiState } from "./hand-ui.ts";
import { MapLayerChoices } from "./controllers/map-layers.ts";
import { Takeovers } from "./takeovers.ts";
import type { PhotoUploads } from "./controllers/photo-uploads.ts";
import type { RedactReminder } from "./controllers/redact.ts";

export class GameRuntime {
  readonly controller: GameController;
  /** Which card sheet is open, shared by the Hand tab and the overlays. */
  readonly handUi = new HandUi();
  /** Which map layers the player switched, kept while the game is open. */
  readonly layers = new MapLayerChoices();
  /**
   * The game's map (SCR-08): drawn by the Map tab. The Game tab reads from
   * it too: the run's newest question and how far the hider is outside their
   * zone. One for the game, so the location the player turned on stays on.
   */
  readonly map: GameMapController;
  /** The feed lives with the game, so a voice message plays across tabs. */
  readonly feed: FeedController;
  /** The uploads of photo answers: they go on when the page is left. */
  readonly photos: PhotoUploads;
  /** Whether the redactor's reminder was shown in a run, for every screen. */
  readonly reminder: RedactReminder;
  readonly #follow: () => void;
  readonly #followUi: () => void;
  /** The cast sheet and the actions on curses, with their evidence. */
  readonly desk: CurseDesk;
  readonly #followDesk: () => void;
  /** The request sheet and the actions on corrections and disputes. */
  readonly corrections: CorrectionDesk;
  readonly #followCorrections: () => void;
  readonly #followLayers: () => void;
  readonly #followClock: () => void;
  /** Which of the takeovers of a pause, a rest or a day start the viewer closed. */
  readonly takeovers = new Takeovers();
  readonly #followTakeovers: () => void;
  readonly #followMap: () => void;
  /**
   * The seekers' map annotations (02 §4.6): off for anyone who is not a
   * seeker of the run being played.
   */
  readonly annotations: AnnotationController;
  readonly #followAnnotations: () => void;

  constructor(
    controller: GameController,
    feed: FeedController,
    photos: PhotoUploads,
    reminder: RedactReminder,
    map: GameMapController,
    desk: CurseDesk,
    corrections: CorrectionDesk,
    annotations: AnnotationController,
  ) {
    this.controller = controller;
    this.annotations = annotations;
    this.#followAnnotations = createSubscriber((update) =>
      annotations.onChange(update)
    );
    this.feed = feed;
    this.photos = photos;
    this.reminder = reminder;
    this.map = map;

    this.#follow = createSubscriber((update) => controller.onChange(update));
    this.#followUi = createSubscriber((update) => this.handUi.onChange(update));
    this.#followLayers = createSubscriber((update) =>
      this.layers.onChange(update)
    );
    this.#followTakeovers = createSubscriber((update) =>
      this.takeovers.onChange(update)
    );
    this.#followClock = createSubscriber((update) => {
      const timer = setInterval(update, 1000);
      return () => clearInterval(timer);
    });
    this.#followMap = createSubscriber((update) => map.onChange(update));
    this.desk = desk;
    this.#followDesk = createSubscriber((update) => desk.onChange(update));
    this.corrections = corrections;
    this.#followCorrections = createSubscriber((update) =>
      corrections.onChange(update)
    );
  }

  /** The request sheet's choices. Reading it in a template follows the desk. */
  get correctionDraft() {
    this.#followCorrections();
    return this.corrections.draft();
  }

  /** What sending the request is doing, and the host's overrides. */
  get correctionStatus() {
    this.#follow();
    this.#followCorrections();
    return {
      sending: this.corrections.sending,
      failure: this.corrections.failure,
      offline: this.corrections.offline,
      overrides: this.corrections.overrides(),
    };
  }

  /**
   * The curses of the run, the cast sheet and what is happening to each curse,
   * as they are now. Reading any of them in a template or an effect follows the
   * game and the desk.
   */
  get curses() {
    this.#follow();
    this.#followDesk();
    return this.desk.curses();
  }

  get castModel() {
    this.#follow();
    this.#followDesk();
    return this.desk.castModel();
  }

  get cast() {
    this.#followDesk();
    return this.desk.flow();
  }

  /** The files of the cast cost. */
  get castEvidence() {
    this.#followDesk();
    return this.desk.castEvidence();
  }

  /** The files of one curse's clear. */
  evidenceOf(scope: string) {
    this.#followDesk();
    return this.desk.uploads.items(scope);
  }

  /** What the actions on one curse are doing. */
  statusOf(curseId: string) {
    this.#follow();
    this.#followDesk();
    return this.desk.statusOf(curseId);
  }

  get notice() {
    this.#followDesk();
    return this.desk.notice;
  }

  /** The game as it is now. Reading it in a template or an effect follows it. */
  get snapshot(): GameSnapshot {
    this.#follow();
    return this.controller.snapshot();
  }

  /**
   * The server's time as this device estimates it, moving once a second while
   * a template or an effect reads it. Day timers and the delivery of a pause
   * follow it (03 §8).
   */
  get now(): Temporal.Instant {
    this.#followClock();
    return this.controller.now();
  }

  /** The takeovers the viewer closed. Reading it in a template follows it. */
  get closedTakeovers(): ReadonlySet<string> {
    this.#followTakeovers();
    return this.takeovers.closed;
  }

  /** Which card sheet is open now. Reading it in a template follows it. */
  get ui(): HandUiState {
    this.#followUi();
    return this.handUi.state;
  }

  /** The player's layer choices. Reading it in a template follows it. */
  get layerChoices(): ReadonlyMap<MapLayerId, boolean> {
    this.#followLayers();
    return this.layers.changed;
  }

  /** The map as it is now. Reading it in a template follows it. */
  get mapSnapshot(): GameMapSnapshot {
    this.#followMap();
    return this.map.snapshot();
  }

  /** The seekers' annotations as they are now. Reading it in a template follows it. */
  get annotationsSnapshot(): AnnotationsSnapshot {
    this.#followAnnotations();
    return this.annotations.snapshot();
  }

  dispose(): void {
    this.annotations.stop();
    this.map.stop();
    this.desk.stop();
    this.corrections.stop();
    this.feed.stop();
    this.photos.stop();
    this.controller.stop();
  }
}

const KEY = Symbol("jetlag.game");

export function setGameRuntime(value: GameRuntime): void {
  setContext(KEY, value);
}

export function getGameRuntime(): GameRuntime {
  const value = getContext<GameRuntime | undefined>(KEY);
  if (value === undefined) throw new Error("No game runtime.");
  return value;
}
