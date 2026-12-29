<script lang="ts">
  import { page } from "$app/state";
  import MapDetailScreen from "#lib/MapDetailScreen.svelte";
</script>

{#key page.params["mapId"]}
  <MapDetailScreen mapId={page.params["mapId"] ?? ""} />
{/key}
