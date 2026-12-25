// Handlers for the room and invite routes (03 §4.2-4.4). The rules live in
// `RoomService`. These turn its refusals into problems.
import { contract } from "@jetlag/api";
import { ipPrefix } from "../auth/ip.ts";
import { RoomError, type RoomService } from "../rooms/service.ts";
import type { ApiContext } from "./context.ts";
import { implementApi } from "./implement.ts";
import { problem } from "./problems.ts";

const os = implementApi(contract);

/** The signed-in user and the room service. The policy has checked the user. */
function parts(context: ApiContext): { userId: string; rooms: RoomService } {
  const { principal, services } = context;
  if (principal?.kind !== "user") throw problem("server.internal");
  if (services.rooms === undefined) throw problem("server.unavailable");
  return { userId: principal.userId, rooms: services.rooms };
}

async function refusals<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof RoomError) throw problem(error.code, error.data);
    throw error;
  }
}

export const roomsRouter = {
  list: os.rooms.list.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() => rooms.list(userId, input));
  }),
  create: os.rooms.create.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    const { mapId, mapVersionId, confirmDeprecated, ...rest } = input;
    return refusals(() => {
      // A map without a version starts on its latest usable one.
      const version = mapVersionId ??
        (mapId === undefined ? undefined : rooms.defaultVersion(userId, mapId));
      if (version === undefined) {
        throw new RoomError("request.invalid", {
          errors: [{
            pointer: "/mapVersionId",
            code: "validation.required",
            params: {},
          }],
        });
      }
      if (version === null) throw new RoomError("room.map_unavailable");
      return rooms.create(userId, { ...rest, mapVersionId: version }, {
        confirmDeprecated,
      });
    });
  }),
  get: os.rooms.get.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() => rooms.viewRevealing(input.roomId, userId));
  }),
  update: os.rooms.update.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    const { roomId, confirmDeprecated, ...patch } = input;
    return refusals(() =>
      rooms.update(userId, roomId, patch, { confirmDeprecated })
    );
  }),
  delete: os.rooms.delete.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() => {
      rooms.delete(userId, input.roomId);
      return { roomId: input.roomId };
    });
  }),
  start: os.rooms.start.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() =>
      rooms.start(userId, input.roomId, { without: input.without })
    );
  }),
  readiness: os.rooms.readiness.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() =>
      rooms.setReadiness(userId, input.roomId, input.ready, input.report)
    );
  }),
  invites: {
    list: os.rooms.invites.list.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() => ({
        items: rooms.listInvites(userId, input.roomId),
      }));
    }),
    create: os.rooms.invites.create.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() =>
        rooms.createInvite(userId, input.roomId, {
          reset: input.reset,
          maxUses: input.maxUses,
        })
      );
    }),
    revoke: os.rooms.invites.revoke.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() => {
        rooms.revokeInvite(userId, input.roomId, input.inviteId);
        return { inviteId: input.inviteId };
      });
    }),
  },
  teams: {
    create: os.rooms.teams.create.handler(({ context, input }) => {
      const { rooms } = parts(context);
      return refusals(() =>
        rooms.createTeam(input.roomId, {
          name: input.name,
          color: input.color,
        })
      );
    }),
    update: os.rooms.teams.update.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() =>
        rooms.updateTeam(userId, input.roomId, input.teamId, {
          name: input.name,
          color: input.color,
        })
      );
    }),
    delete: os.rooms.teams.delete.handler(({ context, input }) => {
      const { rooms } = parts(context);
      return refusals(() => {
        rooms.deleteTeam(input.roomId, input.teamId);
        return { teamId: input.teamId };
      });
    }),
    shuffle: os.rooms.teams.shuffle.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() => rooms.shuffleTeams(userId, input.roomId));
    }),
  },
  members: {
    update: os.rooms.members.update.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() =>
        rooms.updateMember(userId, input.roomId, input.userId, {
          teamId: input.teamId,
          owner: input.owner,
          trackerOverride: input.trackerOverride,
        })
      );
    }),
    remove: os.rooms.members.remove.handler(({ context, input }) => {
      const { userId, rooms } = parts(context);
      return refusals(() => {
        rooms.removeMember(userId, input.roomId, input.userId);
        return { roomId: input.roomId, userId: input.userId };
      });
    }),
  },
};

export const invitesRouter = {
  preview: os.invites.preview.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() =>
      rooms.preview(userId, input.token, ipPrefix(context.clientKey))
    );
  }),
  accept: os.invites.accept.handler(({ context, input }) => {
    const { userId, rooms } = parts(context);
    return refusals(() =>
      rooms.accept(userId, input.token, ipPrefix(context.clientKey))
    );
  }),
};
