// Handlers for the seekers' annotation routes (02 §4.6). The policy has
// checked that the caller is on the seeker side; the service checks the run.
// Like the feed's writes, the service keeps each write's answer with the game
// and replays it, and the create's `Idempotency-Key` is the annotation's id.
import { contract } from "@jetlag/api";
import type {
  AnnotationService,
  WriteRequest,
} from "../annotations/service.ts";
import type { ApiContext } from "./context.ts";
import { implementApi } from "./implement.ts";
import { problem } from "./problems.ts";

const os = implementApi(contract);

function parts(context: ApiContext): {
  userId: string;
  annotations: AnnotationService;
} {
  const { principal, services } = context;
  if (principal?.kind !== "user") throw problem("server.internal");
  if (services.annotations === undefined) throw problem("server.unavailable");
  return { userId: principal.userId, annotations: services.annotations };
}

/** A write: the caller, the key (the middleware has required a valid one), the replay flag. */
function writeOf(
  context: ApiContext,
  userId: string,
  input: { gameId: string; runId: string },
): WriteRequest {
  return {
    userId,
    gameId: input.gameId,
    runId: input.runId,
    key: context.http.idempotencyKey ?? "",
    onReplay: () => {
      context.state.replayed = true;
    },
  };
}

export const annotationsRouter = {
  list: os.games.annotations.list.handler(({ input, context }) => {
    const { userId, annotations } = parts(context);
    return annotations.list(userId, input.gameId, input.runId, input.after);
  }),
  create: os.games.annotations.create.handler(({ input, context }) => {
    const { userId, annotations } = parts(context);
    return annotations.create(writeOf(context, userId, input), {
      shape: input.shape,
      ...(input.editedAt === undefined ? {} : { editedAt: input.editedAt }),
    });
  }),
  update: os.games.annotations.update.handler(({ input, context }) => {
    const { userId, annotations } = parts(context);
    return annotations.update(
      writeOf(context, userId, input),
      input.annotationId,
      {
        shape: input.shape,
        ...(input.editedAt === undefined ? {} : { editedAt: input.editedAt }),
      },
    );
  }),
  delete: os.games.annotations.delete.handler(({ input, context }) => {
    const { userId, annotations } = parts(context);
    return annotations.delete(
      writeOf(context, userId, input),
      input.annotationId,
    );
  }),
};
