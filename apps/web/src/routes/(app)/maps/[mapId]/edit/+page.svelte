<script lang="ts">
  import { page } from "$app/state";
  import MapEditorScreen from "#lib/MapEditorScreen.svelte";
</script>

{#key page.params["mapId"]}
  <MapEditorScreen mapId={page.params["mapId"] ?? ""} />
{/key}
