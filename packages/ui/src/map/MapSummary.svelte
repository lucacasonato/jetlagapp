<!--
  The text alternative to the map (04 §5.7). It says what the map shows in
  sentences: how many stations, which layers are on, where each player is in
  terms of how old their location is, and the hiding zones. A screen reader
  reads it instead of the canvas, and `MapView`'s `describedBy` points at it.
  Sighted players can open it too.

  It describes only what was given to it, which is what the map shows: the
  caller has already left out what the viewer may not see (D6).
-->
<script lang="ts">
  import { type LayerGroup, layerMessageKey, type MapLayerId, stalenessTier, type ZoneInput } from "@jetlag/map";
  import { getClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { type MapPlayer, measuredAt } from "./map.ts";

  interface Props {
    groups: readonly LayerGroup[];
    values: ReadonlySet<MapLayerId>;
    players?: readonly MapPlayer[];
    zones?: readonly ZoneInput[];
    /** "214 of 8,512 stations remain". */
    remaining?: { readonly remaining: number; readonly total: number } | undefined;
    /** What each question on the map shows, in words (the caller's sentences). */
    questions?: readonly { readonly id: string; readonly text: TextContent }[];
    /** Share of the game area the questions have ruled out, 0 to 1. */
    eliminatedShare?: number | undefined;
    now?: Temporal.Instant | undefined;
    /** The id of the element, for `MapView`'s `describedBy`. */
    id?: string | undefined;
  }

  const {
    groups,
    values,
    players = [],
    zones = [],
    remaining,
    questions = [],
    eliminatedShare,
    now,
    id,
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = getClockContext();
  const at = $derived(measuredAt(now, clock?.now(), players));

  const stations = $derived(groups.flatMap((g) => g.items).find((i) => i.id === "stations"));
  const layerNames = $derived(
    new Intl.ListFormat(messages.locale, { style: "long", type: "conjunction" }).format(
      groups.flatMap((g) => g.items).filter((i) => values.has(i.id)).map((i) =>
        messages.resolve({ key: layerMessageKey(i.id) })
      ),
    ),
  );
  const anyOn = $derived(groups.some((g) => g.items.some((i) => values.has(i.id))));

  const playerLines = $derived.by(() => {
    if (at === undefined) return [];
    return players.map((p) => {
      const tier = stalenessTier(p.fixAt, at);
      const name = p.group === "self" ? messages.resolve({ key: "maps.player.you" }) : p.name;
      return {
        id: p.id,
        text: {
          key: `maps.player.label.${tier}`,
          params: { name, role: p.role, age: at.since(p.fixAt, { largestUnit: "second" }), at: p.fixAt },
        },
      };
    });
  });
</script>

<section class="summary" {id} aria-labelledby="{id ?? 'summary'}-title">
  <Text id="{id ?? 'summary'}-title" msg={{ key: "maps.summary.title" }} role="bodyStrong" as="h2" />
  {#if stations !== undefined && values.has("stations") && stations.count !== undefined}
    <Text msg={{ key: "maps.summary.stations", params: { count: stations.count } }} role="callout" as="p" />
  {/if}
  {#if remaining !== undefined}
    <Text
      msg={{ key: "maps.summary.remaining", params: { remaining: remaining.remaining, total: remaining.total } }}
      role="callout"
      as="p"
    />
  {/if}
  {#if anyOn}
    <Text msg={{ key: "maps.summary.layers", params: { layers: layerNames } }} role="callout" as="p" />
  {:else}
    <Text msg={{ key: "maps.summary.layersNone" }} role="callout" as="p" />
  {/if}

  <Text msg={{ key: playerLines.length === 0 ? "maps.summary.playersNone" : "maps.summary.players" }} role="callout" as="p" />
  {#if playerLines.length > 0}
    <ul class="lines">
      {#each playerLines as line (line.id)}
        <li><Text msg={line.text} role="callout" /></li>
      {/each}
    </ul>
  {/if}

  {#if eliminatedShare !== undefined && values.has("eliminated")}
    <Text
      msg={{ key: "maps.summary.eliminated", params: { percent: Math.round(eliminatedShare * 100) } }}
      role="callout"
      as="p"
    />
  {/if}
  {#if questions.length > 0 && values.has("questions")}
    <Text msg={{ key: "maps.summary.questions" }} role="callout" as="p" />
    <ul class="lines">
      {#each questions as question (question.id)}
        <li><Text msg={question.text} role="callout" /></li>
      {/each}
    </ul>
  {/if}

  {#if zones.length > 0}
    <Text msg={{ key: "maps.summary.zones" }} role="callout" as="p" />
    <ul class="lines">
      {#each zones as zone (zone.id)}
        <li>
          <Text
            msg={{ key: `maps.summary.zone.${zone.variant}`, params: { radius: { metres: zone.radiusM } } }}
            role="callout"
          />
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    margin: 0;
    padding-inline-start: var(--wp-space-500);
  }
</style>
