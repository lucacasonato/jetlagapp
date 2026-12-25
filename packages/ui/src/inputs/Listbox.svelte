<!--
  The popup list of a combobox (SearchField suggestions, searchable Select).
  The input keeps the focus and names the active option with
  `aria-activedescendant`, so options are not focusable themselves. Pressing
  an option does not take the focus from the input.
-->
<script lang="ts">
  import Surface from "../foundations/Surface.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { type ListboxOption, optionId } from "./combobox.ts";

  interface Props {
    id: string;
    /** The name of the list for assistive technology. */
    labelledby: string;
    options: readonly ListboxOption[];
    /** Index of the active option, or -1. */
    active: number;
    selectedId?: string | undefined;
    onSelect: (id: string) => void;
    /** Shown, in place of the list, when there are no options. */
    empty?: TextContent | undefined;
    /** The caller places the list (in a layer). Otherwise it hangs below its parent. */
    placed?: boolean;
  }

  const { id, labelledby, options, active, selectedId, onSelect, empty, placed = false }: Props = $props();
</script>

<div class={["popup", placed && "placed"]}>
  <Surface level={3} radius="md" tone="raised" border="subtle">
    {#if options.length === 0}
      <div class="list empty">
        {#if empty !== undefined}<Text msg={empty} tone="secondary" />{/if}
      </div>
    {:else}
    <ul class="list" {id} role="listbox" aria-labelledby={labelledby}>
      {#each options as option, index (option.id)}
        <!-- The input has the focus and drives the list with the keyboard. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={optionId(id, index)}
          class="option"
          role="option"
          aria-selected={option.id === selectedId}
          aria-disabled={option.disabled || undefined}
          data-active={index === active || undefined}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => !option.disabled && onSelect(option.id)}
        >
          <Text msg={option.label} tone="inherit" />
        </li>
      {/each}
    </ul>
    {/if}
  </Surface>
</div>

<style>
  .popup {
    position: absolute;
    inset-inline: 0;
    inset-block-start: 100%;
    z-index: 2;
    margin-block-start: var(--wp-space-100);
  }

  .popup.placed {
    position: static;
    margin: 0;
  }

  .list {
    margin: 0;
    padding: var(--wp-space-100);
    list-style: none;
    max-block-size: 16rem;
    overflow-y: auto;
  }

  .empty {
    padding: var(--wp-space-300);
  }

  .option {
    display: flex;
    align-items: center;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-sm);
    cursor: pointer;
  }

  .option[data-active] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .option[aria-selected="true"] {
    font-weight: 700;
  }

  .option[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  @media (hover: hover) {
    .option:hover:not([aria-disabled="true"], [data-active]) {
      background: var(--wp-sys-surface-sunken);
    }
  }
</style>
