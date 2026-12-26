<!--
  Story harness for Pressable: a pressable that counts its presses, so the
  interaction tests can see whether a press went through.
-->
<script lang="ts">
  import { waiting } from "@jetlag/fixtures/messages";
  import type { TextContent } from "../msg.ts";
  import Inline from "./Inline.svelte";
  import Pressable from "./Pressable.svelte";
  import Text from "./Text.svelte";

  interface Props {
    label: TextContent;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    busy?: boolean;
    pressed?: boolean | undefined;
    /** The press removes the control, with focus still on it. */
    vanishes?: boolean;
    /** The press makes the control busy, with the pointer still on it. */
    busies?: boolean;
  }

  const { label, disabled = false, disabledReason, busy = false, pressed, vanishes = false, busies = false }: Props =
    $props();

  let count = $state(0);
  let present = $state(true);
  let pending = $state(false);
</script>

<Inline gap="300" align="center">
  {#if present}
    <span class="face">
      <Pressable
        {disabled}
        {disabledReason}
        busy={busy || pending}
        {pressed}
        radius="md"
        onPress={() => {
          count += 1;
          if (vanishes) present = false;
          if (busies) pending = true;
        }}
      >
        <span class="inner"><Text msg={label} tone="inherit" role="button" /></span>
      </Pressable>
    </span>
  {/if}
  <span data-testid="count"><Text msg={waiting(count)} role="callout" numeric /></span>
</Inline>

<style>
  .face {
    display: contents;
    --wp-pressable-bg: var(--wp-accent-container);
    --wp-pressable-fg: var(--wp-on-accent-container);
  }

  .inner {
    padding-inline: var(--wp-space-400);
  }
</style>
