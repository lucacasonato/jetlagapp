<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart, storyRoomSettings } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import RoomSettingsSummary from "./RoomSettingsSummary.svelte";

  const { Story } = defineMeta({
    title: "Lobby/RoomSettingsSummary",
    component: RoomSettingsSummary,
    parameters: { status: "beta" },
  });
</script>

<!-- A large game over three days with a hard out. The viewer is in Tokyo, so every time has a second line. -->
<Story name="MultiDay">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <RoomSettingsSummary room={storyRoomSettings("multiDay")} viewerTimeZone="Asia/Tokyo" />
    </ClockStage>
  {/snippet}
</Story>

<!-- One session and no expansion: no game days to list. Imperial units, and a newer map version that the pin ignores. The visual baseline. -->
<Story name="SingleSession">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="800" align="stretch">
        <RoomSettingsSummary room={storyRoomSettings("lobbyForming", { latestVersion: 4 })} viewerTimeZone="Europe/Zurich" />
        <RoomSettingsSummary room={storyRoomSettings("lobbyReady")} viewerTimeZone="Europe/Zurich" />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
