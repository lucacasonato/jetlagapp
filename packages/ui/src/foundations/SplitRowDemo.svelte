<!--
  Story harness for SplitRow: a column of the same row, one per state, with
  the state forced (hover and press need no pointer, and the screenshot is the
  same every run). Not part of the design system.
-->
<script lang="ts">
  import { displayMessages, fixtureMessages } from "@jetlag/fixtures/messages";
  import IconButton from "../actions/IconButton.svelte";
  import ForcedStates from "../harness/ForcedStates.svelte";
  import Icon from "./Icon.svelte";
  import SplitRow from "./SplitRow.svelte";
  import Stack from "./Stack.svelte";
  import Text from "./Text.svelte";

  interface Props {
    /** Forces the keyboard focus onto this part of the first row. */
    focus?: "main" | "control" | undefined;
  }

  const { focus }: Props = $props();

  // Rest, row hover, control hover (the row is hovered too), pressed, selected.
  const ROWS = ["rest", "hover", "control", "press", "selected"] as const;
</script>

<ForcedStates
  forced={[
    { target: ".wp-split-row", state: "hover", index: 1 },
    { target: ".wp-split-row", state: "hover", index: 2 },
    { target: ".actions .pressable", state: "hover", index: 2 },
    { target: ".wp-split-row", state: "press", index: 3 },
  ]}
  focus={focus === "main" ? ".wp-split-row > .pressable" : focus === "control" ? ".actions .pressable" : undefined}
>
  <div class="rows">
    <Stack gap="200">
      {#each ROWS as state (state)}
        <div class="slot" data-state={state}>
          <SplitRow pressed={state === "selected" ? true : undefined} onPress={() => {}}>
            <span class="face">
              <Icon name="map.area" />
              <span class="text">
                <Text msg={displayMessages.row.title} role="bodyStrong" maxLines={1} />
                <Text msg={displayMessages.row.subtitle} role="footnote" tone="secondary" />
              </span>
            </span>
            {#snippet actions()}
              <IconButton icon="ui.more" label={fixtureMessages.icon.radar} onPress={() => {}} />
            {/snippet}
          </SplitRow>
        </div>
      {/each}
    </Stack>
  </div>
</ForcedStates>

<style>
  .rows {
    --wp-row-bg: var(--wp-sys-surface-sunken);
    --wp-row-edge: var(--wp-accent);
    max-inline-size: 24rem;
    padding: var(--wp-space-400);
  }

  .face {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-300);
    min-inline-size: 0;
    text-align: start;
  }

  .text {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }
</style>
