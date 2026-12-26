<script lang="ts">
  import { page } from "$app/state";
  import LobbyScreen from "#lib/LobbyScreen.svelte";
</script>

{#key page.params["roomId"]}
  <LobbyScreen roomId={page.params["roomId"] ?? ""} />
{/key}
