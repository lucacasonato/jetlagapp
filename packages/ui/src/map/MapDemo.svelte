<!--
  Story harness for the map components (DS-10a): a map with its controls,
  legend, layer list, credits and summary wired the way a screen wires them.
  It holds the state a screen would (layers on, legend open, following) and a
  clock for the age of the players. It is not part of the design system.
-->
<script lang="ts">
  import { mapMessages, tapped } from "@jetlag/fixtures/messages";
  import {
    type CameraState,
    type CameraTarget,
    defaultVisible,
    distanceOrigin,
    excludedArea,
    featureDetails,
    type LayerAvailability,
    layerGroups,
    legendSections,
    type MapHit,
    type MapLayerId,
    type MultiPoly,
    OVERLAY_LAYER_IDS,
    possibleArea,
    type QuestionOverlay,
    shownExclusion,
    stalenessTier,
  } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import { getThemeContext } from "../context/theme.ts";
  import Disclosure from "../containers/Disclosure.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import type { MapHandle, MapPlayer, MapSource } from "./map.ts";
  import FeatureDetail from "./FeatureDetail.svelte";
  import LayerToggle from "./LayerToggle.svelte";
  import MapAttribution from "./MapAttribution.svelte";
  import MapControls from "./MapControls.svelte";
  import MapLegend from "./MapLegend.svelte";
  import MapSummary from "./MapSummary.svelte";
  import MapView from "./MapView.svelte";
  import {
    storyBorder,
    storyMapNow,
    type StoryMap,
    storyPlayers,
    storyStationStates,
    type StoryView,
    storyZones,
  } from "../storydata-map.ts";
  import type { StationState, ZoneInput } from "@jetlag/map";

  interface Props {
    map: StoryMap;
    view?: StoryView;
    /** Layers switched on besides the defaults. */
    also?: readonly MapLayerId[];
    /** Layers left off. */
    without?: readonly MapLayerId[];
    players?: readonly MapPlayer[] | undefined;
    /** Hiding zones; default: the story's zones for the view. */
    zones?: readonly ZoneInput[] | undefined;
    elimination?: boolean;
    /** The station or place whose details start open. */
    selected?: { readonly kind: "station" | "poi"; readonly id: string } | undefined;
    /** Question geometry, as the viewer may see it. */
    questions?: readonly QuestionOverlay[];
    /** What the questions' sentences say, for the summary. */
    questionTexts?: readonly { readonly id: string; readonly text: TextContent }[];
    /** The engine's mask. It is joined with what the questions rule out. */
    eliminated?: MultiPoly | undefined;
    candidates?: MultiPoly | undefined;
    /** Share ruled out, for the summary. */
    eliminatedShare?: number | undefined;
    remaining?: { readonly remaining: number; readonly total: number } | undefined;
    /** Station states from the elimination engine; replaces `elimination`. */
    states?: ReadonlyMap<string, StationState> | undefined;
    basemap?: boolean;
    source?: MapSource;
    camera?: CameraTarget | undefined;
    legendOpen?: boolean;
    layersOpen?: boolean;
    creditsOpen?: boolean;
    /** Buttons that move the clock on, to watch players age. */
    scrub?: boolean;
    summary?: boolean;
    /** Seconds the clock starts after the fixes were made. */
    start?: number;
    height?: "phone" | "tall" | "fill";
  }

  const {
    map,
    view = "seeker",
    also = [],
    without = [],
    players: given,
    zones: givenZones,
    elimination = false,
    questions = [],
    questionTexts = [],
    eliminated,
    candidates,
    eliminatedShare,
    remaining,
    states,
    basemap = true,
    source = "online",
    camera,
    legendOpen = false,
    layersOpen = false,
    creditsOpen = false,
    scrub = false,
    summary = true,
    start = 0,
    height = "phone",
    selected,
  }: Props = $props();

  const theme = getThemeContext();

  const available = $derived<LayerAvailability>(
    view === "seeker"
      ? { players: ["self", "team", "seekers"], zones: ["revealed"] }
      : { players: ["self", "seekers"], zones: ["own", "revealed"] },
  );
  const overlays = $derived(
    OVERLAY_LAYER_IDS.filter((id) =>
      id === "questions" ? questions.length > 0 : id === "eliminated" ? eliminated !== undefined : candidates !== undefined
    ),
  );
  const groups = $derived(layerGroups(map.scene, { ...available, overlays }));
  // The layers the story starts with. The person's choices replace them.
  const initial = $derived(
    new Set<MapLayerId>([...defaultVisible(groups), ...also].filter((id) => !without.includes(id))),
  );
  let chosen = $state<ReadonlySet<MapLayerId> | undefined>();
  const visible = $derived(chosen ?? initial);

  // What the app's controller works out: what the answers rule out, joined
  // with the engine's mask into one shape, and the edge of what is left.
  const border = $derived(storyBorder(map));
  const exclusion = $derived.by(() => {
    const own = excludedArea(questions, border);
    return { questions: own, all: eliminated === undefined ? own : excludedArea([], border, [own, eliminated]) };
  });
  const hatched = $derived(shownExclusion(exclusion, visible));
  const possible = $derived(candidates === undefined ? undefined : possibleArea(border, exclusion.all));

  let offset = $state<number | undefined>();
  const seconds = $derived(offset ?? start);
  const now = $derived(storyMapNow().add({ seconds }));
  const players = $derived(given ?? storyPlayers(map, view));
  const zones = $derived(givenZones ?? storyZones(map, view));
  const stationStates = $derived(states ?? (elimination ? storyStationStates(map) : undefined));

  let handle = $state<MapHandle>();
  let live = $state<CameraState>();
  let following = $state(false);
  // What is open is the layer list's and the legend's own state, bound, so
  // the buttons show it however they close (✕, Escape, a press outside).
  // svelte-ignore state_referenced_locally
  let showLayers = $state(layersOpen);
  // svelte-ignore state_referenced_locally
  let showLegend = $state(legendOpen);
  let creditsOpened = $state<boolean | undefined>();
  let layersButton = $state<HTMLButtonElement>();
  let legendButton = $state<HTMLButtonElement>();
  let hit = $state<MapHit>({ kind: "none" });
  // The station or place whose details are open. A tap on another opens it.
  // svelte-ignore state_referenced_locally
  let picked = $state<{ kind: "station" | "poi"; id: string } | undefined>(selected);

  const showCredits = $derived(creditsOpened ?? creditsOpen);

  const own = $derived(players.find((p) => p.group === "self"));
  const details = $derived(
    picked === undefined
      ? undefined
      : featureDetails(map.scene, picked, distanceOrigin(own?.position, zones)),
  );
  $effect(() => {
    const here = own;
    if (following && here !== undefined) {
      handle?.moveTo({ center: here.position, zoom: live?.zoom ?? 16 }, false);
    }
  });

  const sections = $derived(
    legendSections({
      scene: map.scene,
      visible,
      stationStates: new Set(stationStates?.values() ?? []),
      players: players.map((p) => ({
        role: p.role,
        group: p.group,
        tier: stalenessTier(p.fixAt, now),
      })),
      zones: zones.map((z) => z.variant),
      questions: questions.map((q) => ({ geometry: q.geometry, mode: q.mode })),
      eliminated: hatched.length > 0,
      candidates: candidates !== undefined && candidates.length > 0,
    }),
  );

  function set(id: MapLayerId, on: boolean): void {
    const next = new Set(visible);
    if (on) next.add(id);
    else next.delete(id);
    chosen = next;
  }

  function setMany(ids: readonly MapLayerId[], on: boolean): void {
    const next = new Set(visible);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    chosen = next;
  }

  const summaryId = $props.id();
</script>

<div class="demo" data-look={theme.look} data-height={height}>
  <div class="frame">
    <MapView
      scene={map.scene}
      basemap={basemap ? map.basemap : null}
      {source}
      {visible}
      {players}
      {zones}
      {questions}
      eliminated={hatched}
      candidates={possible}
      {stationStates}
      {camera}
      {now}
      describedBy={summaryId}
      bind:handle
      onCamera={(c) => (live = c)}
      onGesture={() => (following = false)}
      selected={details === undefined ? undefined : picked}
      onTap={(h) => {
        hit = h;
        if (h.kind === "station" || h.kind === "poi") picked = { kind: h.kind, id: h.id };
      }}
    >
      <MapControls
        bearing={live?.bearing ?? 0}
        {following}
        locateDisabled={own === undefined}
        layersOpen={showLayers}
        legendOpen={showLegend}
        bind:layersElement={layersButton}
        bind:legendElement={legendButton}
        onZoomIn={() => handle?.zoomIn()}
        onZoomOut={() => handle?.zoomOut()}
        onCompass={() => handle?.resetNorth()}
        onFit={() => handle?.fit()}
        onLocate={() => {
          following = !following;
          if (following && own !== undefined) handle?.moveTo({ center: own.position, zoom: 16 });
        }}
        onLayers={() => (showLayers = !showLayers)}
        onLegend={() => (showLegend = !showLegend)}
      />
      <MapLegend
        {sections}
        bind:expanded={showLegend}
        toggle={false}
        placement="overlay"
        anchor={legendButton}
      />
      <MapAttribution entries={map.attribution} expanded={showCredits} placement="overlay" />
    </MapView>
    <!-- Beside the map, not in it: on a wide window it takes its room. -->
    <FeatureDetail {details} onClose={() => (picked = undefined)} />
  </div>

  <LayerToggle
    {groups}
    values={visible}
    onChange={set}
    onGroup={setMany}
    bind:open={showLayers}
    anchor={layersButton}
  />

  {#if scrub}
    <div class="actions">
      <Button
        variant="secondary"
        label={mapMessages.action.advance}
        onPress={() => (offset = seconds + 30)}
      />
      <Button
        variant="ghost"
        label={mapMessages.action.reset}
        onPress={() => (offset = start)}
      />
    </div>
  {/if}

  <div class="readout">
    <Text
      msg={hit.kind === "none" ? mapMessages.state.tapNone : tapped(hit.kind, hit.id)}
      role="caption"
      tone="secondary"
    />
  </div>

  {#if summary}
    <Disclosure title={{ key: "maps.summary.title" }} level={3}>
      <MapSummary
        id={summaryId}
        {groups}
        values={visible}
        {players}
        {zones}
        questions={questionTexts}
        {eliminatedShare}
        {remaining}
        {now}
      />
    </Disclosure>
  {/if}
</div>

<style>
  .demo {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
  }

  .frame {
    position: relative;
    box-sizing: border-box;
    flex: 1;
    min-block-size: 30rem;
    border-radius: var(--wp-radius-md);
    overflow: hidden;
  }

  .demo[data-height="tall"] .frame {
    min-block-size: 42rem;
  }

  .demo[data-height="fill"] .frame {
    min-block-size: 70vh;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .readout {
    min-block-size: var(--wp-space-600);
  }
</style>
