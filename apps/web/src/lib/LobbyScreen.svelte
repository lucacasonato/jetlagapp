<!--
  The lobby screen (controller): owns the lobby model of one room, passes what
  it knows to the views and the player's actions back to it. A room that has
  started goes to the game, after the start sequence when the page was open
  as it started.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { getMessagesContext, Skeleton, userText } from "@jetlag/ui";
  import { onMount } from "svelte";
  import LobbyView from "../views/LobbyView.svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import type { SequenceView } from "../views/lobby.ts";
  import StartSequenceView from "../views/StartSequence.svelte";
  import { getAppContext } from "./context.ts";
  import { LobbyModel, type InviteStore, type LobbyState } from "./controllers/lobby.ts";
  import { LobbyNotifications, type LobbyNotificationState } from "./controllers/lobby-notifications.ts";
  import { onForeground } from "./controllers/shell-notifications.ts";
  import { browserFacts } from "./controllers/readiness-report.ts";
  import { lobbyExitNotice, postNotice } from "./controllers/notices.ts";
  import { lobbyOf, sequenceOf } from "./controllers/rooms.ts";
  import { problemText } from "./controllers/problem-text.ts";
  import { StartSequence, type SequenceState } from "./controllers/start-sequence.ts";
  import { storageOrUndefined } from "./controllers/identity.ts";
  import { INVITE_KEY } from "./controllers/user-storage.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  interface Props {
    roomId: string;
  }

  const { roomId }: Props = $props();

  const { app } = getAppContext();
  const messages = getMessagesContext();


  /** The invite made for this tab, kept in its session so a reload reuses it. */
  const invites: InviteStore = {
    load(id) {
      try {
        const text = storageOrUndefined("sessionStorage")?.getItem(INVITE_KEY + id);
        return text == null ? undefined : JSON.parse(text);
      } catch {
        return undefined;
      }
    },
    save(id, invite) {
      try {
        storageOrUndefined("sessionStorage")?.setItem(INVITE_KEY + id, JSON.stringify(invite));
      } catch {
        // Without storage the invite lasts until the page does.
      }
    },
  };

  // The room does not change under a screen: another room is another page.
  // svelte-ignore state_referenced_locally
  const model = new LobbyModel({
    roomId,
    api: app.http.api.rooms,
    facts: () =>
      browserFacts(
        app.native && app.bridge.capabilities.has("location.permission.v1")
          ? app.bridge.location
          : undefined,
        app.pushSync !== undefined ? app.bridge.push : undefined,
      ),
    teamName: (number) =>
      messages.resolve(ref("lobby.teams.defaultName", { number })),
    invites,
  });

  // svelte-ignore state_referenced_locally
  const notifications = new LobbyNotifications({
    primers: app.primers,
    store: storageOrUndefined("localStorage"),
    autoPrompt: app.native,
    sync: app.pushSync === undefined ? undefined : () => app.pushSync!.sync(),
  });
  let notificationState = $state<LobbyNotificationState>("granted");
  let lobby = $state.raw<LobbyState>(model.state);
  let sequence = $state.raw<SequenceState | undefined>(undefined);
  // Whether the room was already started when it was first read.
  let startedAtOpen: boolean | undefined;

  const show = new StartSequence(
    { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (id) => clearTimeout(id as number) },
    (next) => (sequence = next),
  );

  function openGame(replace: boolean): void {
    void goto(`/games/${encodeURIComponent(roomId)}`, { replaceState: replace });
  }

  // The player is out of the room (left, or it was deleted): back to the
  // games list, with a note saying why.
  let exited = false;
  function exitLobby(state: LobbyState): void {
    if (exited || state.exit === undefined) return;
    exited = true;
    const name = state.room?.settings.name;
    if (name !== undefined) postNotice(lobbyExitNotice(state.exit, name));
    void goto("/", { replaceState: true });
  }

  function onState(next: LobbyState): void {
    lobby = next;
    if (next.phase === "exited") {
      exitLobby(next);
      return;
    }
    if (next.phase === "loading" || next.phase === "failed") return;
    const started = next.phase === "started";
    startedAtOpen ??= started;
    if (!started || sequence !== undefined) return;
    if (startedAtOpen) {
      model.stop();
      openGame(true);
    } else {
      model.stop();
      show.begin();
    }
  }

  onMount(() => {
    const stop = model.subscribe(onState);
    void model.start();
    const visible = () => {
      if (document.visibilityState === "visible") void model.refresh();
    };
    document.addEventListener("visibilitychange", visible);
    const stopNotifications = notifications.onChange((next) => (notificationState = next));
    // Back from the system settings: read what the system says again.
    const stopForeground = onForeground({ window, document }, () => void notifications.refresh());
    return () => {
      stop();
      model.stop();
      show.stop();
      document.removeEventListener("visibilitychange", visible);
      stopNotifications();
      stopForeground();
      notifications.stop();
    };
  });

  // The primer waits for the lobby itself: not over a skeleton or an error.
  let arrived = false;
  $effect(() => {
    if (arrived || lobby.room === undefined) return;
    arrived = true;
    void notifications.arrive();
  });

  const room = $derived(lobby.room);
  const data = $derived(room === undefined ? undefined : lobbyOf(room, app.locale));
  const title = $derived(room === undefined ? undefined : userText(room.settings.name));

  const sequenceView = $derived.by((): SequenceView | undefined => {
    if (room === undefined || sequence === undefined) return undefined;
    const facts = sequenceOf(room);
    const first = facts.firstTeam;
    return {
      phase: sequence.phase,
      count: sequence.count,
      runs: facts.runs,
      headline: facts.hiding || first === undefined
        ? ref("lobby.sequence.youHide")
        : ref("lobby.sequence.otherHides", { team: first.name }),
      body: facts.hiding
        ? ref("lobby.sequence.youHideBody")
        : ref("lobby.sequence.otherHidesBody"),
    };
  });

  const invite = $derived.by(() => {
    const state = lobby.invite;
    return state.kind === "failed"
      ? { kind: "failed" as const, message: problemText(state.error) }
      : state;
  });

  async function copy(url: string): Promise<void> {
    await navigator.clipboard.writeText(url);
  }

  const share = typeof navigator !== "undefined" && "share" in navigator
    ? (url: string) => {
      void navigator.share({
        title: messages.resolve(ref("lobby.invite.shareTitle")),
        text: messages.resolve(ref("lobby.invite.shareText", { link: url })),
      }).catch(() => {
        // The sheet was closed without sharing.
      });
    }
    : undefined;
</script>

<Screen id="lobby" {...title === undefined ? {} : { title }}>
  {#if data !== undefined}
    <LobbyView
      {data}
      {invite}
      busy={lobby.busy}
      error={lobby.actionError === undefined ? undefined : problemText(lobby.actionError)}
      onMove={(userId, to) => void model.move(userId, to)}
      onReady={(ready) => void model.setReady(ready)}
      onAddTeam={() => void model.addTeam()}
      onShuffle={() => void model.shuffle()}
      onRemoveTeam={(teamId) => void model.removeTeam(teamId)}
      onStart={() => void model.startGame()}
      onOpenInvite={() => void model.openInvite()}
      onCopy={copy}
      onShare={share}
      onResetInvite={() => void model.resetInvite()}
      onRetryInvite={() => void model.openInvite()}
      notifications={notificationState === "granted" ? undefined : notificationState}
      onNotifications={() => void notifications.press()}
      onOpenSettings={() => void goto(`/rooms/${encodeURIComponent(roomId)}/settings`)}
      onOpenRules={(href) => void goto(href)}
      onLeaveRoom={() => void model.leaveRoom()}
      onDismissError={() => model.dismissError()}
    />
    {#if sequenceView !== undefined}
      <StartSequenceView sequence={sequenceView} onContinue={() => openGame(false)} />
    {/if}
  {:else if lobby.phase === "failed"}
    <ErrorFrame
      title={ref("lobby.failedTitle")}
      body={problemText(lobby.error)}
      onRetry={() => void model.refresh()}
      exitLabel={ref("common.action.goToGames")}
      onExit={() => void goto("/")}
    />
  {:else}
    <div class="loading" data-testid="lobby-loading">
      <Skeleton shape="card" label={ref("lobby.loading")} />
    </div>
  {/if}
</Screen>

<style>
  .loading {
    box-sizing: border-box;
    padding: var(--wp-space-400);
  }
</style>
