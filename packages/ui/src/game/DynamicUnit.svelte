<!--
  A rules length printed in both unit systems (04 §5.4; V2-2). The two members
  are not conversions of each other (radar: a quarter mile or 500 m), so the
  component takes both and shows the one the game uses. It has no unit prop:
  inside a game it reads the game's unit system, outside one the locale picks
  it. `showAlternate` is for places that are not a game (the rules reference,
  map authoring): it adds the other system in brackets.

  The visible text is short ("¼ mi"). Assistive technology reads the long
  form ("a quarter mile").
-->
<script lang="ts">
  import type { ImperialLength, MetricLength } from "@jetlag/rules";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { formatDistance } from "../format/formatters.ts";

  interface Props {
    imperial: ImperialLength;
    metric: MetricLength;
    /** Not in a game: also show the other system. Ignored inside a game. */
    showAlternate?: boolean;
  }

  const { imperial, metric, showAlternate = false }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const paired = $derived({ imperial, metric });

  const own = $derived(formatDistance(messages.formatContext, paired));
  const spoken = $derived(formatDistance(messages.formatContext, paired, { display: "long" }));
  const alternate = $derived.by(() => {
    if (game !== undefined || !showAlternate) return undefined;
    const c = messages.formatContext;
    const units = c.units ?? (own === formatDistance({ ...c, units: "imperial" }, paired) ? "imperial" : "metric");
    const other = units === "imperial" ? "metric" : "imperial";
    return {
      short: formatDistance({ ...c, units: other }, paired),
      long: formatDistance({ ...c, units: other }, paired, { display: "long" }),
    };
  });
  const shown = $derived({ key: "game.dynamicUnit.value", params: { value: own } });
  const shownBoth = $derived(
    alternate === undefined
      ? undefined
      : { key: "game.dynamicUnit.both", params: { value: own, other: alternate.short } },
  );
  const read = $derived(
    alternate === undefined
      ? { key: "game.dynamicUnit.value", params: { value: spoken } }
      : { key: "game.dynamicUnit.bothSpoken", params: { value: spoken, other: alternate.long } },
  );
</script>

<span class="unit">
  <span class="digits" aria-hidden="true">{messages.resolve(shownBoth ?? shown)}</span>
  <VisuallyHidden>{messages.resolve(read)}</VisuallyHidden>
</span>

<style>
  .unit {
    display: inline;
    font: inherit;
    color: inherit;
  }

  /* Numbers and units read left to right, also in right-to-left text. */
  .digits {
    direction: ltr;
    unicode-bidi: isolate;
    font-variant-numeric: tabular-nums;
  }
</style>
