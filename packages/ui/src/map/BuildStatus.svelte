<!--
  The draft's build at a glance, in the editor's bar on every step (SCR-04c):
  not built, waiting for a builder, building (step i of n), failed ("Show
  why"), built (at what time), or built before the draft changed. A press
  opens the details: the Review step's build section.

  The text is short so it fits a phone's bar, and is cut with an ellipsis on
  a narrow one; its title keeps the whole text.
-->
<script lang="ts">
  import Spinner from "../display/Spinner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { MsgRef } from "../msg.ts";
  import { BUILD_STEPS, type BuildView } from "./map-editor.ts";

  interface Props {
    build: BuildView;
    /** When the build finished, for "Built 14:02". */
    finishedAt?: Temporal.Instant | undefined;
    /** Opens the build's details (the Review step). */
    onOpen?: (() => void) | undefined;
  }

  const { build, finishedAt, onOpen }: Props = $props();
  const messages = getMessagesContext();

  const text = $derived.by((): MsgRef => {
    switch (build.state) {
      case "none":
        return { key: "maps.editor.status.none" };
      case "queued":
        return { key: "maps.editor.status.queued" };
      case "running":
        return {
          key: "maps.editor.status.running",
          params: {
            index: build.step === undefined ? 1 : BUILD_STEPS.indexOf(build.step) + 1,
            count: BUILD_STEPS.length,
          },
        };
      case "failed":
        return { key: "maps.editor.status.failed" };
      case "stale":
        return { key: "maps.editor.status.stale" };
      case "succeeded":
        return finishedAt === undefined
          ? { key: "maps.editor.status.succeededNoTime" }
          : { key: "maps.editor.status.succeeded", params: { at: finishedAt } };
    }
  });
  const tone = $derived(
    build.state === "failed"
      ? "danger"
      : build.state === "stale"
      ? "warning"
      : build.state === "succeeded"
      ? "success"
      : "neutral",
  );
  const busy = $derived(build.state === "queued" || build.state === "running");
</script>

<span class="status" data-build-status={build.state} data-tone={tone}>
  <Pressable
    radius="md"
    iosPress="highlight"
    onPress={() => onOpen?.()}
  >
    <span class="face" title={messages.resolve(text)}>
      {#if busy}
        <Spinner size="sm" decorative />
      {:else}
        <Icon
          name={build.state === "failed"
            ? "ui.error"
            : build.state === "stale"
            ? "ui.warning"
            : build.state === "succeeded"
            ? "ui.success"
            : "ui.info"}
          size="sm"
        />
      {/if}
      <span class="text"><Text msg={text} role="footnote" tone="inherit" maxLines={1} /></span>
    </span>
  </Pressable>
</span>

<style>
  .status {
    display: inline-flex;
    min-inline-size: 0;
    max-inline-size: 16rem;
  }

  .status :global(.pressable) {
    min-inline-size: 0;
  }

  .face {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-200);
    border-radius: var(--wp-radius-md);
    box-sizing: border-box;
    color: var(--wp-sys-text-secondary);
  }

  .text {
    min-inline-size: 0;
    overflow: hidden;
  }

  .status[data-tone="danger"] .face {
    color: var(--wp-sys-status-danger-fg);
  }

  .status[data-tone="warning"] .face {
    color: var(--wp-sys-status-warning-fg);
  }

  .status[data-tone="success"] .face {
    color: var(--wp-sys-status-success-fg);
  }
</style>
