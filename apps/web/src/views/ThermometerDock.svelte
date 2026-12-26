<!--
  A thermometer that was started and is not asked yet (03 §5.4, G6), docked at
  the bottom of the tab like a mini player: one row with the distance
  travelled and the button that finishes it. A tap on the row opens the rest:
  what is left, where the position stands and the free cancel. The server
  judges the distance. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Icon,
    Pressable,
    ProgressBar,
    QuestionCategoryIcon,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import LocationNote from "./LocationNote.svelte";
  import type { ThermometerView } from "./questions.ts";

  interface Props {
    thermometer: ThermometerView;
    onFinish: () => void;
    onCancel: () => void;
    onRetryLocation: () => void;
  }

  const { thermometer, onFinish, onCancel, onRetryLocation }: Props = $props();

  let expanded = $state(false);

  const travelled = $derived(thermometer.travelledM);
  const travelledText = $derived(
    travelled === undefined
      ? ref("game.questions.thermo.waiting")
      : ref("game.questions.thermo.travelled", {
        travelled: { metres: Math.round(travelled) },
      }),
  );
  const status = $derived(
    thermometer.farEnough
      ? ref("game.questions.thermo.ready")
      : travelled === undefined
      ? ref("game.questions.thermo.waiting")
      : ref("game.questions.thermo.toGo", {
        left: { metres: Math.round(thermometer.targetM - travelled) },
      }),
  );
</script>

<div
  class="dock"
  data-testid="thermometer"
  data-ready={thermometer.farEnough || undefined}
  data-expanded={expanded || undefined}
>
  <div class="row">
    <div class="summary" data-testid="thermometer-toggle">
      <Pressable
        onPress={() => (expanded = !expanded)}
        label={ref("game.questions.thermo.title")}
        pressed={expanded}
        radius="md"
      >
        <span class="face">
          <QuestionCategoryIcon category="thermometer" size="md" />
          <span class="info">
            <Text msg={travelledText} role="bodyStrong" numeric />
          </span>
          <span class="chevron"><Icon name="ui.chevronRight" size="sm" /></span>
        </span>
      </Pressable>
    </div>
    <div data-testid="finish-thermometer">
      <Button
        label={ref("game.questions.thermo.finish")}
        loading={thermometer.sending}
        disabled={!thermometer.farEnough}
        disabledReason={travelled === undefined
        ? ref("game.questions.thermo.waiting")
        : ref("game.questions.thermo.tooShort", {
          travelled: { metres: Math.round(travelled) },
        })}
        onPress={onFinish}
      />
    </div>
  </div>
  <ProgressBar
    value={Math.min(travelled ?? 0, thermometer.targetM)}
    max={thermometer.targetM}
    tone={thermometer.farEnough ? "success" : "accent"}
    thickness="thin"
    label={ref("game.questions.thermo.bar")}
    valueText={travelledText}
  />

  {#if expanded || thermometer.notice !== undefined ||
      thermometer.location.kind === "denied" ||
      thermometer.location.kind === "unavailable"}
    <div class="more">
      {#if expanded}
        <Text
          msg={status}
          role="callout"
          tone={thermometer.farEnough ? "success" : "secondary"}
        />
      {/if}
      <LocationNote
        location={thermometer.location}
        onRetry={onRetryLocation}
        quiet
      />
      {#if thermometer.notice !== undefined}
        <Banner
          tone="warning"
          title={ref("game.questions.notice.title")}
          body={thermometer.notice}
        />
      {/if}
      {#if expanded}
        <div data-testid="cancel-thermometer">
          <Button
            label={ref("game.questions.thermo.cancel")}
            variant="ghost"
            onPress={onCancel}
          />
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* Docked at the bottom of the tab, above the tab bar: it never floats over
     the middle of the list. */
  .dock {
    position: sticky;
    inset-block-end: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-400);
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .summary {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .summary :global(.pressable) {
    inline-size: 100%;
  }

  .face {
    display: flex;
    text-align: start;
    align-items: center;
    gap: var(--wp-space-300);
    padding-block: var(--wp-space-100);
  }

  .chevron {
    display: inline-flex;
    transform: rotate(-90deg);
  }

  .dock[data-expanded] .chevron {
    transform: rotate(90deg);
  }

  .info {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .more {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding-block-end: var(--wp-space-100);
  }
</style>
