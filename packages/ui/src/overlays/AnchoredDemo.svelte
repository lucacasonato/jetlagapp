<!--
  Story harness for Popover, Menu and Tooltip: one trigger and the thing it
  opens, with a readout of the last menu choice for the tests.
-->
<script lang="ts">
  import { displayMessages, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ActionButton from "../internal/ActionButton.svelte";
  import Menu from "./Menu.svelte";
  import type { MenuEntry } from "./menu.ts";
  import Popover from "./Popover.svelte";
  import Tooltip from "./Tooltip.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Icon from "../foundations/Icon.svelte";

  interface Props {
    kind: "popover" | "menu" | "tooltip";
    initiallyOpen?: boolean;
    placement?: string;
  }

  const { kind, initiallyOpen = false, placement }: Props = $props();

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  let anchor = $state<HTMLElement>();
  let chosen = $state("none");

  const items: readonly MenuEntry[] = [
    { id: "rename", label: displayMessages.action.rename },
    { id: "share", label: displayMessages.action.share },
    { kind: "divider" },
    {
      kind: "group",
      items: [
        { id: "undo", label: displayMessages.action.undo, disabled: true },
        { id: "delete", label: displayMessages.action.delete, destructive: true },
      ],
    },
  ];
</script>

<Stack gap="600" align="start">
  {#if kind === "tooltip"}
    <Tooltip content={displayMessages.tooltip.text} placement={placement ?? "top"}>
      {#snippet children({ describedby })}
        <Pressable label={displayMessages.action.share} {describedby} radius="pill">
          <Icon name="ui.info" size="md" />
        </Pressable>
      {/snippet}
    </Tooltip>
  {:else}
    <span bind:this={anchor} class="anchor">
      <ActionButton label={displayMessages.action.open} onPress={() => (open = !open)} />
    </span>
    <span data-testid="chosen"><Text msg={value(chosen)} /></span>
  {/if}
</Stack>

{#if kind === "popover"}
  <Popover bind:open {anchor} title={displayMessages.popover.title} placement={placement ?? "bottom-start"}>
    <Stack gap="200">
      <Text msg={displayMessages.popover.title} role="bodyStrong" as="p" />
      <Text msg={displayMessages.popover.body} role="callout" tone="secondary" as="p" />
      <ActionButton label={displayMessages.action.cancel} variant="text" onPress={() => (open = false)} />
    </Stack>
  </Popover>
{:else if kind === "menu"}
  <Menu
    bind:open
    {anchor}
    label={displayMessages.action.open}
    {items}
    placement={placement ?? "bottom-start"}
    onSelect={(id) => (chosen = id)}
  />
{/if}

<style>
  .anchor {
    display: inline-flex;
  }
</style>
