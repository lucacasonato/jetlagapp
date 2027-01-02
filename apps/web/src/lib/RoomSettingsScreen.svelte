<!--
  The settings of a room (controller): reads the room, passes what it knows to
  the view and the host's delete back to the model. When the room is gone, or
  was deleted from here, it goes to the games list with a note.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { Skeleton, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import RoomSettingsView from "../views/RoomSettingsView.svelte";
  import { getAppContext } from "./context.ts";
  import { lobbyExitNotice, postNotice } from "./controllers/notices.ts";
  import { problemText } from "./controllers/problem-text.ts";
  import { RoomSettingsModel, type RoomSettingsState } from "./controllers/room-settings.ts";
  import { settingsViewOf } from "./controllers/rooms.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  interface Props {
    roomId: string;
  }

  const { roomId }: Props = $props();

  const { app } = getAppContext();

  // The room does not change under a screen: another room is another page.
  // svelte-ignore state_referenced_locally
  const model = new RoomSettingsModel(roomId, app.http.api.rooms);
  let shown = $state.raw<RoomSettingsState>(model.state);
  let exited = false;

  function onState(next: RoomSettingsState): void {
    shown = next;
    if (next.phase !== "exited" || exited || next.exit === undefined) return;
    exited = true;
    const name = next.room?.settings.name;
    if (name !== undefined) postNotice(lobbyExitNotice(next.exit, name));
    void goto("/", { replaceState: true });
  }

  onMount(() => {
    const stop = model.subscribe(onState);
    void model.load();
    return stop;
  });

  const room = $derived(shown.room);
</script>

<Screen id="roomSettings">
  {#if room !== undefined && shown.phase === "ready"}
    <RoomSettingsView
      settings={settingsViewOf(room)}
      host={room.viewer.role === "owner"}
      deleting={shown.deleting}
      error={shown.error === undefined ? undefined : problemText(shown.error)}
      onDelete={() => void model.deleteRoom()}
      onDismissError={() => model.dismissError()}
    />
  {:else if shown.phase === "failed"}
    <ErrorFrame
      title={ref("lobby.failedTitle")}
      body={problemText(shown.error)}
      onRetry={() => void model.load()}
      exitLabel={ref("common.action.goToGames")}
      onExit={() => void goto("/")}
    />
  {:else}
    <Stack gap="300" padding="400">
      <Skeleton shape="card" label={ref("lobby.loading")} />
    </Stack>
  {/if}
</Screen>
