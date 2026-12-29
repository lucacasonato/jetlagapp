<!--
  The Basics step's panel (03 §4.1 step 1): the map's name and description,
  the region the build extracts (a Geofabrik path, "europe/monaco") and the
  map's time zone. Text is reported when the field is left or Enter is
  pressed, not on every key, since each report is a saved edit.

  `missing` lists what the draft still needs before it can be built; the
  panel says so at the top.
-->
<script lang="ts">
  import Banner from "../feedback/Banner.svelte";
  import Text from "../foundations/Text.svelte";
  import Select from "../inputs/Select.svelte";
  import TextArea from "../inputs/TextArea.svelte";
  import TextField from "../inputs/TextField.svelte";
  import { userText } from "../msg.ts";

  interface Props {
    /** Author content. */
    title: string;
    description?: string;
    region?: string | undefined;
    timeZone?: string | undefined;
    /** The IANA zones to pick from. */
    zones: readonly string[];
    /** What the draft needs before a build: `region`, `timeZone`, `border`. */
    missing?: readonly ("region" | "timeZone" | "border")[];
    readOnly?: boolean;
    onTitle?: ((title: string) => void) | undefined;
    onDescription?: ((description: string) => void) | undefined;
    onRegion?: ((region: string) => void) | undefined;
    onTimeZone?: ((zone: string) => void) | undefined;
  }

  const {
    title,
    description = "",
    region,
    timeZone,
    zones,
    missing = [],
    readOnly = false,
    onTitle,
    onDescription,
    onRegion,
    onTimeZone,
  }: Props = $props();

  const REGION = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;

  // What is typed, until the field is left.
  let typedTitle = $state<string>();
  let typedDescription = $state<string>();
  let typedRegion = $state<string>();

  const regionText = $derived(typedRegion ?? region ?? "");
  const regionBad = $derived(regionText !== "" && !REGION.test(regionText.trim()));
  const zoneOptions = $derived(zones.map((z) => ({ value: z, label: userText(z) })));

  function commitTitle(): void {
    if (typedTitle === undefined) return;
    if (typedTitle.trim() !== "") onTitle?.(typedTitle);
    typedTitle = undefined;
  }
  function commitDescription(): void {
    if (typedDescription === undefined) return;
    onDescription?.(typedDescription);
    typedDescription = undefined;
  }
  function commitRegion(): void {
    if (typedRegion === undefined) return;
    const value = typedRegion.trim();
    if (REGION.test(value)) {
      onRegion?.(value);
      typedRegion = undefined;
    }
  }
</script>

<div class="basics" data-map-basics>
  {#if missing.length > 0}
    <Banner
      tone="info"
      title={{ key: "maps.editor.basics.needsTitle" }}
      body={{ key: `maps.editor.basics.needs.${missing[0]}` }}
    />
  {:else}
    <Text msg={{ key: "maps.editor.basics.guide" }} role="footnote" tone="secondary" />
  {/if}

  <div class="field" onfocusout={commitTitle}>
    <TextField
      label={{ key: "maps.editor.basics.title" }}
      value={typedTitle ?? title}
      maxlength={120}
      required
      readonly={readOnly}
      error={typedTitle !== undefined && typedTitle.trim() === "" ? { key: "maps.editor.basics.titleNeeded" } : undefined}
      onInput={(v) => (typedTitle = v)}
      onSubmit={commitTitle}
    />
  </div>

  <div class="field" onfocusout={commitDescription}>
    <TextArea
      label={{ key: "maps.editor.basics.description" }}
      value={typedDescription ?? description}
      maxlength={2000}
      minRows={2}
      maxRows={6}
      readonly={readOnly}
      onInput={(v) => (typedDescription = v)}
    />
  </div>

  <div class="field" onfocusout={commitRegion}>
    <TextField
      label={{ key: "maps.editor.basics.region" }}
      value={regionText}
      placeholder={{ key: "maps.editor.basics.regionPlaceholder" }}
      supportingText={{ key: "maps.editor.basics.regionHelp" }}
      error={regionBad ? { key: "maps.editor.basics.regionInvalid" } : undefined}
      readonly={readOnly}
      autocomplete="off"
      onInput={(v) => (typedRegion = v)}
      onSubmit={commitRegion}
    />
  </div>

  <Select
    label={{ key: "maps.editor.basics.timeZone" }}
    options={zoneOptions}
    value={timeZone}
    placeholder={{ key: "maps.editor.basics.timeZonePlaceholder" }}
    supportingText={{ key: "maps.editor.basics.timeZoneHelp" }}
    searchable
    disabled={readOnly}
    onChange={(z) => onTimeZone?.(z)}
  />
</div>

<style>
  .basics {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .field {
    display: contents;
  }
</style>
