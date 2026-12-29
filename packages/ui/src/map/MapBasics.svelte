<!--
  The Basics step's panel (03 §4.1 step 1): the map's name and description
  and the map's time zone. The region the map's data comes from is not asked:
  the server picks it from the border. Text is reported when the field is left or Enter is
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
    timeZone?: string | undefined;
    /** The IANA zones to pick from. */
    zones: readonly string[];
    /** What the draft needs before a build: `timeZone`, `border`. */
    missing?: readonly ("timeZone" | "border")[];
    readOnly?: boolean;
    onTitle?: ((title: string) => void) | undefined;
    onDescription?: ((description: string) => void) | undefined;
    onTimeZone?: ((zone: string) => void) | undefined;
  }

  const {
    title,
    description = "",
    timeZone,
    zones,
    missing = [],
    readOnly = false,
    onTitle,
    onDescription,
    onTimeZone,
  }: Props = $props();

  // What is typed, until the field is left.
  let typedTitle = $state<string>();
  let typedDescription = $state<string>();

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
