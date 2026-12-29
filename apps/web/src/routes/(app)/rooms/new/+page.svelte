<!--
  Create room (03 §4.2, L1). The page is the controller: it builds the room
  controller from the app's API client, follows its model and hands the view
  the callbacks.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getFullScreenOverlays } from "@jetlag/ui";
  import { onMount } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { RoomCreateController } from "#lib/controllers/room-create.ts";
  import { watchWide } from "#lib/controllers/viewport.ts";
  import Screen from "#lib/Screen.svelte";
  import RoomCreate from "../../../../views/room-create/RoomCreate.svelte";

  const { app } = getAppContext();
  // Creating a room is a flow: the tab bar steps aside while it is open, and
  // the screen takes its room, so the actions reach the bottom of the window.
  const fullScreen = getFullScreenOverlays();

  // The map named in the address ("Create room with this map") is read once.
  const controller = new RoomCreateController({
    api: app.http.api,
    navigate: (path) => void goto(path),
    locale: app.measurementLocale,
    units: app.account.units,
    deviceZone: Temporal.Now.timeZoneId(),
    initialMapId: page.url.searchParams.get("mapId") ?? undefined,
  });

  let model = $state(controller.model);
  let host = $state<HTMLElement>();

  onMount(() => {
    const release = fullScreen?.register({ reclaimBar: true });
    const stop = controller.subscribe(() => {
      model = controller.model;
    });
    // One page of sections when there is room for it, a stepper otherwise.
    const stopWatching = host === undefined
      ? () => {}
      : watchWide(host, (wide) => controller.setWide(wide));
    void controller.start();
    return () => {
      release?.();
      stopWatching();
      stop();
      controller.dispose();
    };
  });
</script>

<Screen id="roomNew">
  <div class="host" bind:this={host}>
    <RoomCreate {model} actions={controller.actions} />
  </div>
</Screen>

<style>
  .host {
    inline-size: 100%;
  }
</style>
