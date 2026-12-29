// The curse page and the blocking sheet draw the same view and send the same
// intents. This builds the view's props from the game runtime and wires its
// callbacks to the curse desk, so the two controllers stay thin.
import type { MediaService } from "./controllers/media-service.ts";
import { clearScope } from "./controllers/curse-desk.ts";
import { type DetailContext, detailOf } from "./controllers/curse-detail.ts";
import type { CurseView } from "./controllers/curse-model.ts";
import type { GameReady } from "./controllers/game.ts";
import type { GameRuntime } from "./game-runtime.ts";
import type {
  CurseActions,
  CurseDetail,
  CurseViewer,
} from "../views/curses.ts";

/** The detail of one curse, as the viewer of this game sees it. */
export function curseDetail(
  runtime: GameRuntime,
  ready: GameReady,
  curse: CurseView,
  media: MediaService,
): CurseDetail {
  const viewer: CurseViewer = ready.model.role;
  const members = new Map(
    ready.facts.members.map((m) => [m.membershipId, m.displayName]),
  );
  const context: DetailContext = {
    viewer,
    size: ready.facts.settings.size,
    nameOf: (id) => members.get(id) ?? "?",
    src: (mediaId) => media.thumb(mediaId),
    status: runtime.statusOf(curse.id),
    evidence: runtime.evidenceOf(clearScope(curse.id)),
    offline: runtime.cast.offline,
  };
  return detailOf(curse, context);
}

/** What the viewer's taps on one curse do. */
export function curseActions(
  runtime: GameRuntime,
  curseId: string,
): CurseActions {
  const { desk } = runtime;
  const scope = clearScope(curseId);
  return {
    onRequest: (source) => void desk.uploads.pick(scope, source),
    onRemove: (id) => desk.uploads.remove(scope, id),
    onRetry: (id) => desk.uploads.retry(scope, id),
    onClaim: (caption) => void desk.claim(curseId, caption),
    onDwell: () => void desk.startDwell(curseId),
    onSatisfy: (caption) => void desk.satisfy(curseId, undefined, caption),
    onWatch: () => void desk.reportWatch(curseId),
    onHangmanLost: () => void desk.logHangman(curseId, "seekers_lost"),
    onDoorway: (name) => void desk.startDoorway(curseId, name),
    onForced: () => void desk.completeForced(curseId),
    onMapping: (categories) => void desk.setMapping(curseId, categories),
    onRoll: (face) => void desk.rollSpotty(curseId, face),
    onConfirm: () => void desk.confirm(curseId),
    onDispute: () => void desk.dispute(curseId),
  };
}
