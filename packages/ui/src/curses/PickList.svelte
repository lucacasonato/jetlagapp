<!--
  One choice out of a long list (03 §5.8, §5.9): the station of a Time Trap,
  the question of the Gilded Inquiry or the Soothsayer, the guess of the Long
  Shot. A search field over a radio group, with the count of what matches.
  The list is the screen's: names are user text or already resolved, so the
  search can read them. Choosing is not confirming: the screen has its own
  button. Views only (V2-17).
-->
<script lang="ts">
  import Icon from "../foundations/Icon.svelte";
  import RadioGroup from "../inputs/RadioGroup.svelte";
  import SearchField from "../inputs/SearchField.svelte";
  import Spinner from "../display/Spinner.svelte";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import { filterPicks, groupPicks, type PickOption } from "./pick.ts";

  interface Props {
    /** Names the group for assistive technology, and the sheet's heading. */
    label: TextContent;
    options: readonly PickOption[];
    value?: string | undefined;
    /** The list is still being read. */
    loading?: boolean;
    onChange?: ((value: string) => void) | undefined;
  }

  let {
    label,
    options,
    value = $bindable(),
    loading = false,
    onChange,
  }: Props = $props();

  let query = $state("");
  const shown = $derived(filterPicks(options, query));
  const sections = $derived(groupPicks(shown));
  const choices = (list: readonly PickOption[]) =>
    list.map((option) => ({
      value: option.value,
      label: userText(option.label),
      ...(option.hint === undefined ? {} : { description: option.hint }),
      ...(option.trailing === undefined ? {} : { trailing: option.trailing }),
    }));

  function choose(next: string): void {
    value = next;
    onChange?.(next);
  }
</script>

<div class="pick" data-testid="pick-list">
  {#if loading}
    <div class="center">
      <Spinner size="md" label={{ key: "game.pick.loading" }} />
    </div>
  {:else}
    <SearchField
      label={{ key: "game.pick.search" }}
      placeholder={{ key: "game.pick.search" }}
      value={query}
      onInput={(next: string) => (query = next)}
    />
    <Text msg={{ key: "game.pick.count", params: { count: shown.length } }} role="caption" tone="secondary" numeric />
    {#if shown.length === 0}
      <Text msg={{ key: "game.pick.empty" }} role="callout" />
    {:else}
      <div class="options">
        {#each sections as section (section.group?.id ?? "")}
          <section class="section" data-group={section.group?.id}>
            {#if section.group !== undefined}
              <h3 class="heading">
                {#if section.group.icon !== undefined}
                  <Icon name={section.group.icon} size="sm" />
                {/if}
                <Text msg={section.group.label} role="label" tone="secondary" as="span" />
              </h3>
            {/if}
            <RadioGroup
              label={section.group?.label ?? label}
              options={choices(section.options)}
              {value}
              onChange={choose}
            />
          </section>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .pick {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .center {
    display: flex;
    justify-content: center;
    padding: var(--wp-space-400);
  }

  /* The sheet's title names the list, so the legend is for assistive technology. */
  .options :global(legend) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .options {
    max-block-size: 18rem;
    overflow-y: auto;
  }

  .heading {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    margin: 0;
    padding-block: var(--wp-space-200) var(--wp-space-100);
  }
</style>
