<!--
  The page of an onboarding screen (view). Every screen of the sign-in flow
  sits in one, so their edges and actions line up. Three layouts:

  - `stack` (iOS and Android looks on a phone): the screen's height, content
    at the top and the actions at the bottom, above the home indicator. With
    the keyboard open the actions sit just above it: the screen's body pads
    by `--wp-keyboard-inset` (`StackScreen`) and the page fills the rest.
    Content too tall for that scrolls inside the body. The actions
    are full width, the filled primary first and text buttons under it.
  - `inline` (web look on a phone): the actions follow the content.
  - `panel` (any look, wide window): a centred panel. The title and the way
    back are inside it; the screen draws no top bar (`OnboardingHeader`).
-->
<script lang="ts">
  import { Heading, IconButton, Text, useLook } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { getOnboardingHeader, WIDE_QUERY } from "./onboarding-frame.ts";

  interface Props {
    /** The test id of the screen. */
    name: string;
    children: Snippet;
    /** The screen's buttons, primary first. */
    actions?: Snippet | undefined;
    /** The content takes the height given (for a component with its own actions). */
    fill?: boolean;
  }

  const { name, children, actions, fill = false }: Props = $props();

  const look = useLook();
  const header = getOnboardingHeader();
  const wide = new MediaQuery(WIDE_QUERY, false);
  const layout = $derived(
    wide.current ? "panel" : look.value === "web" ? "inline" : "stack",
  );
</script>

<div
  class="page"
  data-testid={name}
  data-layout={layout}
  data-look={look.value}
  data-barless={header?.bar === false || undefined}
>
  <div class="column" data-fill={fill || undefined}>
    {#if header?.own}
      <div class="header">
        {#if header.onBack !== undefined}
          <span class="back">
            <IconButton
              icon="nav.back"
              label={{ key: "common.action.back" }}
              onPress={header.onBack}
            />
          </span>
        {/if}
        <Heading msg={header.title} level={1} />
      </div>
    {/if}
    <div class="content">
      {@render children()}
    </div>
    {#if actions !== undefined}
      <div class="actions">
        {@render actions()}
      </div>
    {/if}
  </div>
</div>

<!-- The wordmark over the panel, for a sense of where you are. -->
{#if layout === "panel"}
  <span class="mark" aria-hidden="true">
    <Text msg={{ key: "common.app.name" }} role="cardTitle" tone="inherit" />
  </span>
{/if}

<style>
  .page {
    display: flex;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 100%;
    padding-inline: var(--wp-space-400);
  }

  .column {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-600);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 28rem;
    padding-block: var(--wp-space-400);
  }

  .header {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }

  /* The arrow lines up with the title and the content, as in a top bar: the
     rest of its touch target reaches into the margin. */
  .back {
    display: inline-flex;
    margin-inline-start: calc((var(--wp-size-icon-md) - var(--wp-size-target-min)) / 2);
  }

  .content {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .column[data-fill] .content {
    flex: 1;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  /* No top bar: the screen pads for the status bar (StackScreen); this is the
     space a bar's title would have taken. */
  .page[data-barless]:not([data-layout="panel"]) .column {
    padding-block-start: var(--wp-space-800);
  }

  /* Phone, iOS and Android: actions at the bottom of the screen. The screen's
     body already pads for the home indicator (StackHost `safeBottom`). */
  .page[data-layout="stack"] .column {
    flex: 1;
    /* Over the keyboard the actions sit a little closer to its edge. */
    padding-block-end: max(
      var(--wp-space-300),
      calc(var(--wp-space-400) - var(--wp-keyboard-inset, 0px))
    );
  }

  .page[data-layout="stack"] .actions {
    margin-block-start: auto;
  }

  /* Web on a phone: the content and its actions, then the page ends. */
  .page[data-layout="inline"] .column {
    padding-block: var(--wp-space-500) var(--wp-space-800);
  }

  /* Wide: a centred panel with the title inside. */
  .page[data-layout="panel"] {
    align-items: center;
    padding-block: var(--wp-space-1600);
  }

  .page[data-layout="panel"] .column {
    max-inline-size: 30rem;
    padding: var(--wp-space-1000) var(--wp-space-1000) var(--wp-space-800);
    border-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-2-shadow);
    outline: 1px solid var(--wp-sys-border-subtle);
  }

  .page[data-layout="panel"] .column[data-fill] {
    min-block-size: 26rem;
  }

  .page[data-layout="panel"] .actions {
    padding-block-start: var(--wp-space-200);
  }

  .mark {
    position: absolute;
    inset-block-start: var(--wp-space-600);
    inset-inline-start: var(--wp-space-800);
    color: var(--wp-sys-text-primary);
    pointer-events: none;
  }
</style>
