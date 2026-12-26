<!--
  Where the map goes. TODO(SCR-08): the map surface replaces this slot. Until
  then it holds the space so the status panel sits where it will end up.
-->
<script lang="ts">
  import { Icon, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
</script>

<div class="slot" data-testid="map-slot">
  <Stack align="center" gap="200">
    <Icon name="nav.map" size="lg" />
    <Text msg={ref("game.map.slot.title")} role="headline" tone="secondary" />
    <Text msg={ref("game.map.slot.body")} role="callout" tone="secondary" />
  </Stack>
</div>

<style>
  .slot {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    min-block-size: 10rem;
    padding: var(--wp-space-400);
    background: var(--wp-sys-surface-sunken);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
    color: var(--wp-sys-text-secondary);
  }
</style>
