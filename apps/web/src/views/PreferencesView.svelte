<!--
  Preferences (03 §2.5, P6): how the app looks and the units used when the
  player authors a map, as grouped rows. Units for a room or a game are the
  room's own (V2-2); this one never applies there. A view: props in,
  callbacks out.
  TODO(SCR-03): time format, language and data saver have nothing to switch
  yet (no 12 or 24 hour option in the formatters, English only, no media
  thumbnails).
-->
<script lang="ts">
  import {
    Banner,
    SegmentedControl,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import SettingsPage from "./SettingsPage.svelte";
  import type { Appearance, UnitsChoice } from "./profile.ts";

  interface Props {
    appearance: Appearance;
    units: UnitsChoice;
    /** Saving the units is in flight. */
    saving?: boolean;
    error?: TextContent | undefined;
    onAppearance: (value: Appearance) => void;
    onUnits: (value: UnitsChoice) => void;
    onDismissError: () => void;
  }

  const {
    appearance,
    units,
    saving = false,
    error,
    onAppearance,
    onUnits,
    onDismissError,
  }: Props = $props();

  const appearanceOptions = [
    { value: "system", label: { key: "profile.preferences.appearanceSystem" } },
    { value: "light", label: { key: "profile.preferences.appearanceLight" } },
    { value: "dark", label: { key: "profile.preferences.appearanceDark" } },
  ] as const;

  const unitOptions = [
    { value: "metric", label: { key: "lobby.room.units.metric" } },
    { value: "imperial", label: { key: "lobby.room.units.imperial" } },
  ] as const;
</script>

<SettingsPage name="profile-preferences" title={{ key: "profile.preferences.title" }}>
  {#if error !== undefined}
    <Banner tone="danger" title={error} dismissible onDismiss={onDismissError} />
  {/if}

  <section class="group" data-testid="pref-appearance">
    <div class="head"><Text msg={{ key: "profile.preferences.appearance" }} role="footnote" tone="secondary" /></div>
    <SegmentedControl
      label={{ key: "profile.preferences.appearanceLabel" }}
      options={appearanceOptions}
      value={appearance}
      onChange={(value) => onAppearance(value as Appearance)}
    />
  </section>

  <section class="group" data-testid="pref-units">
    <div class="head"><Text msg={{ key: "profile.preferences.units" }} role="footnote" tone="secondary" /></div>
    <SegmentedControl
      label={{ key: "profile.preferences.units" }}
      options={unitOptions}
      value={units}
      disabled={saving}
      onChange={(value) => onUnits(value as UnitsChoice)}
    />
    <p class="hint"><Text msg={{ key: "profile.preferences.unitsHint" }} role="footnote" tone="secondary" /></p>
  </section>
</SettingsPage>

<style>
  .group {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .head {
    display: flex;
    align-items: flex-end;
    min-block-size: 2rem;
    padding: 0 var(--wp-space-400) var(--wp-space-100);
  }

  .hint {
    margin: 0;
    padding: var(--wp-space-100) var(--wp-space-400) 0;
  }
</style>
