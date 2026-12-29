// Puts the browser behind the feed controller: the audio element, the
// position, the clipboard, links and the one-off hint. The controller takes
// each of them as an option, so its tests use fakes and this is the one place
// that touches `window`.
import { systemLocalClock } from "@jetlag/client";
import type { App } from "./app.ts";
import { FeedController } from "./feed.ts";
import type { GameController } from "./game.ts";
import type { RedactReminder } from "./redact.ts";
import { VoicePlayer } from "./voice-player.ts";

const HINT_KEY = "jetlag.feed.voiceHint";

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function createFeedController(
  app: App,
  game: GameController,
  openMap: () => void,
  reminder: RedactReminder,
): FeedController {
  const player = new VoicePlayer({
    audio: () => new Audio(),
    resolve: (mediaId) => app.media.fetchDownload(mediaId),
    onPlayed: (messageId) => feed.played(messageId),
  });
  const feed: FeedController = new FeedController({
    game,
    media: app.media,
    bridge: app.bridge.media,
    canRecord: app.bridge.capabilities.has("media.audio.v1"),
    canPause: app.bridge.capabilities.has("media.audioPause.v1"),
    connectivity: app.connectivity,
    now: () => app.http.serverClock.now(),
    syncClock: () => app.http.syncClock(),
    player,
    locate: () =>
      new Promise((resolve) => {
        if (typeof navigator === "undefined" || !navigator.geolocation) {
          return resolve(undefined);
        }
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
          () => resolve(undefined),
          { enableHighAccuracy: true, timeout: 10_000 },
        );
      }),
    openExternal: (url) => {
      globalThis.open(url, "_blank", "noopener");
    },
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Copying is a convenience; a blocked clipboard is not an error here.
      }
    },
    mono: () => systemLocalClock.mono().total({ unit: "milliseconds" }),
    hint: {
      seen: () => storage()?.getItem(HINT_KEY) === "1",
      markSeen: () => {
        try {
          storage()?.setItem(HINT_KEY, "1");
        } catch {
          // Without storage the hint shows again next time.
        }
      },
    },
    openMap,
    appleMaps: app.platform === "ios",
    reminder,
  });
  return feed;
}
