<script lang="ts">
  import { page } from "$app/state";
  import RoomSettingsScreen from "#lib/RoomSettingsScreen.svelte";
</script>

{#key page.params["roomId"]}
  <RoomSettingsScreen roomId={page.params["roomId"] ?? ""} />
{/key}
