<!--
  The review step (04 §5.7 `ValidationList` and `PublishDialog`, 02 §1.11,
  §1.12): build the draft, see what the checks found, and publish.

  - Build: queued (waiting for a builder), never built (a button, disabled with the reason while the draft
    lacks what a build needs), running (the step and a progress bar),
    built from this draft, built but the draft changed since (build again),
    failed (why, and Try again).
  - Checks: the validation report (`ValidationList`), each entry linked to
    the map. Once built, every warning has a checkbox.
  - Publish: the changelog note (required, up to 500 characters, shown to
    hosts whose rooms could upgrade), and Publish. The button says why it
    cannot go yet: no current build, errors, warnings not acknowledged, no
    note. Then publishing, published (the version number), or failed.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import ProgressBar from "../display/ProgressBar.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import TextArea from "../inputs/TextArea.svelte";
  import LiveRegion from "../a11y/LiveRegion.svelte";
  import type { TextContent } from "../msg.ts";
  import { useLook } from "../context/look.ts";
  import {
    BUILD_STEPS,
    type BuildView,
    MAX_CHANGELOG_CHARS,
    publishBlocker,
    type PublishState,
    type ValidationEntry,
  } from "./map-editor.ts";
  import ValidationList from "./ValidationList.svelte";

  interface Props {
    build: BuildView;
    entries?: readonly ValidationEntry[];
    acknowledged?: ReadonlySet<number>;
    /** The entry shown on the map. */
    shown?: number | undefined;
    changelog?: string;
    publishState?: PublishState;
    /** The number of the version once published. */
    publishedVersion?: number | undefined;
    onBuild?: (() => void) | undefined;
    /** Why the draft cannot be built yet ("Set the border first"). */
    buildBlocker?: TextContent | undefined;
    onShow?: ((index: number) => void) | undefined;
    onFix?: ((index: number) => void) | undefined;
    onAcknowledge?: ((index: number, acknowledged: boolean) => void) | undefined;
    onChangelog?: ((text: string) => void) | undefined;
    onPublish?: (() => void) | undefined;
    /** What an entry is about, listed under its check (`ValidationList`). */
    subjectOf?: ((entry: ValidationEntry) => TextContent | undefined) | undefined;
  }

  const {
    build,
    entries = [],
    acknowledged = new Set<number>(),
    shown,
    changelog = "",
    publishState = "idle",
    publishedVersion,
    onBuild,
    buildBlocker,
    onShow,
    onFix,
    onAcknowledge,
    onChangelog,
    onPublish,
    subjectOf,
  }: Props = $props();

  const noop = (): void => {};
  const look = useLook();
  /** Phones: Publish is a full-width button kept at the bottom of the sheet. */
  const docked = $derived(look.value !== "web");
  const stepIndex = $derived(build.step === undefined ? 0 : BUILD_STEPS.indexOf(build.step) + 1);
  const blocker = $derived(publishBlocker({ build, entries, acknowledged, changelog }));
  const checked = $derived(build.state === "succeeded" || build.state === "stale");
</script>

<div class="draft-status" data-draft-status data-build={build.state} data-publish={publishState}>
  <section class="section" aria-labelledby="draft-build">
    <Text msg={{ key: "maps.editor.build.title" }} role="headline" as="h3" id="draft-build" />
    <LiveRegion>
      {#if build.state === "none"}
        <Text msg={{ key: "maps.editor.build.none" }} role="footnote" tone="secondary" />
      {:else if build.state === "queued"}
        <div class="running" data-queued>
          <Text msg={{ key: "maps.editor.build.queued" }} role="bodyStrong" />
        </div>
      {:else if build.state === "running"}
        <div class="running" data-step={build.step}>
          <Text
            msg={{ key: "maps.editor.build.running", params: { index: stepIndex, count: BUILD_STEPS.length } }}
            role="bodyStrong"
          />
          {#if build.step !== undefined}
            <Text msg={{ key: `maps.build.step.${build.step}` }} role="footnote" tone="secondary" />
          {/if}
        </div>
      {:else if build.state === "succeeded"}
        <span class="built">
          <Icon name="ui.success" />
          <Text msg={{ key: "maps.editor.build.succeeded" }} role="body" tone="inherit" />
        </span>
      {/if}
    </LiveRegion>
    {#if build.state === "running" || build.state === "queued"}
      <ProgressBar
        value={stepIndex - 1}
        max={BUILD_STEPS.length}
        label={{ key: "maps.editor.build.progress" }}
        valueText={build.state === "queued"
          ? { key: "maps.editor.build.queued" }
          : { key: "maps.editor.build.running", params: { index: stepIndex, count: BUILD_STEPS.length } }}
      />
    {:else if build.state === "stale"}
      <Banner
        tone="warning"
        title={{ key: "maps.editor.build.stale.title" }}
        body={{ key: "maps.editor.build.stale.body" }}
        actions={[{ label: { key: "maps.editor.build.again" }, onPress: onBuild ?? noop }]}
      />
    {:else if build.state === "failed"}
      <Banner
        tone="danger"
        title={{ key: "maps.editor.build.failed" }}
        body={{ key: `maps.build.failure.${build.failure ?? "internal"}` }}
        actions={[{ label: { key: "maps.editor.retry" }, onPress: onBuild ?? noop }]}
      />
    {/if}
    {#if build.state === "none"}
      <div class="row" data-build-blocked={buildBlocker === undefined ? undefined : true}>
        <Button
          variant="primary"
          label={{ key: "maps.editor.build.start" }}
          disabled={buildBlocker !== undefined}
          disabledReason={buildBlocker}
          onPress={onBuild ?? noop}
        />
      </div>
      {#if buildBlocker !== undefined}
        <Text msg={buildBlocker} role="footnote" tone="secondary" />
      {/if}
    {:else if build.state === "succeeded"}
      <div class="row">
        <Button variant="secondary" label={{ key: "maps.editor.build.again" }} onPress={onBuild ?? noop} />
      </div>
    {/if}
  </section>

  {#if checked || entries.length > 0}
    <section class="section" aria-labelledby="draft-checks">
      <Text msg={{ key: "maps.editor.validation.title" }} role="headline" as="h3" id="draft-checks" />
      <ValidationList
        {entries}
        acknowledged={checked ? acknowledged : undefined}
        {shown}
        {onShow}
        {onFix}
        {onAcknowledge}
        {subjectOf}
      />
    </section>
  {/if}

  <section class="section" aria-labelledby="draft-publish">
    <Text msg={{ key: "maps.editor.publish.title" }} role="headline" as="h3" id="draft-publish" />
    {#if publishState === "published"}
      <Banner
        tone="success"
        title={{ key: "maps.editor.publish.done", params: { version: publishedVersion ?? 0 } }}
        body={{ key: "maps.editor.publish.doneBody" }}
      />
    {:else}
      {#if publishState === "failed"}
        <Banner tone="danger" title={{ key: "maps.editor.publish.failed" }} body={{ key: "maps.editor.publish.failedBody" }} />
      {/if}
      <TextArea
        label={{ key: "maps.editor.publish.changelog" }}
        supportingText={{ key: "maps.editor.publish.changelogHelp" }}
        value={changelog}
        maxlength={MAX_CHANGELOG_CHARS}
        minRows={3}
        required
        disabled={publishState === "publishing"}
        onInput={(text) => onChangelog?.(text)}
      />
    {/if}
  </section>

  {#if publishState !== "published"}
    <div class="publish" data-docked={docked || undefined}>
      {#if blocker !== undefined}
        <span class="blocker" data-blocker={blocker.key}>
          <Text msg={blocker} role="footnote" tone="secondary" />
        </span>
      {/if}
      <Button
        variant="primary"
        size={docked ? "lg" : "md"}
        fullWidth={docked}
        label={{ key: "maps.editor.publish.button" }}
        disabled={blocker !== undefined}
        disabledReason={blocker}
        loading={publishState === "publishing"}
        onPress={onPublish ?? noop}
      />
    </div>
  {/if}
</div>

<style>
  .draft-status {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
  }

  .running {
    display: flex;
    flex-direction: column;
  }

  .built {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-status-success-fg);
  }

  .row {
    display: flex;
    gap: var(--wp-space-200);
  }

  .publish {
    display: flex;
    flex-direction: row-reverse;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--wp-space-200);
  }

  /* With the changelog above it, like the rest of its section. */
  .publish:not([data-docked]) {
    margin-block-start: calc(var(--wp-space-200) - var(--wp-space-400));
  }

  .blocker {
    flex: 1 1 12rem;
    min-inline-size: 0;
  }

  /* Phones: the action at the bottom of the sheet, where the thumb is, with
     its reason above it. It stays in view while the checks scroll. */
  .publish[data-docked] {
    position: sticky;
    inset-block-end: 0;
    z-index: 1;
    flex-direction: column;
    align-items: stretch;
    margin-inline: calc(-1 * var(--wp-space-400));
    padding: var(--wp-space-300) var(--wp-space-400);
    /* The sheet pads for the home indicator below this: not again here. */
    padding-block-end: var(--wp-space-300);
    background: var(--wp-sys-surface-raised);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .publish[data-docked] .blocker {
    flex: none;
    text-align: center;
  }
</style>
