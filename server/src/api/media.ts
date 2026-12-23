// Handlers for the media routes (05 §3.4). The rules live in `MediaService`.
// These turn a missing or failing bucket into `media.unavailable`.
import { contract } from "@jetlag/api";
import type { ApiContext } from "./context.ts";
import { implementApi } from "./implement.ts";
import { problem } from "./problems.ts";
import { ObjectStorageError } from "../drivers/s3.ts";
import type { MediaService } from "../media/service.ts";

const os = implementApi(contract);

/** The signed-in user and the media service. The policy has checked the user. */
function parts(context: ApiContext): { userId: string; media: MediaService } {
  const { principal, services } = context;
  if (principal?.kind !== "user") throw problem("server.internal");
  if (services.media === undefined) throw problem("media.unavailable");
  return { userId: principal.userId, media: services.media };
}

/** Bucket failures are 503s for the client and a log line for us. */
async function guarded<T>(
  context: ApiContext,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      context.state.internalError = error;
      throw problem("media.unavailable");
    }
    throw error;
  }
}

export const mediaRouter = {
  create: os.media.create.handler(({ input, context }) => {
    const { userId, media } = parts(context);
    return guarded(
      context,
      () => media.create(userId, input, context.services.access),
    );
  }),
  upload: os.media.upload.handler(({ input, context }) => {
    const { userId, media } = parts(context);
    return guarded(context, () => media.resume(userId, input.id));
  }),
  complete: os.media.complete.handler(({ input, context }) => {
    const { userId, media } = parts(context);
    return guarded(context, async () => ({
      mediaId: input.id,
      status: await media.complete(userId, input.id, input.parts),
    }));
  }),
  get: os.media.get.handler(({ input, context }) => {
    const { userId, media } = parts(context);
    return guarded(
      context,
      () => media.get(userId, input.id, context.services.access),
    );
  }),
};
