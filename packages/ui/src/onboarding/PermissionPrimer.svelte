<!--
  Explains a permission before the system asks for it (04 §5.2; 03 §3.4):
  location while using, the "sharing during your run" explainer (no prompt),
  notifications, camera, motion and installing the web app. The copy is per
  platform. The location primer says what the plan requires: one While Using
  prompt, keep Precise on, sharing with the screen off only during runs, the
  indicator the platform shows, and that sharing stops at pauses, rest and the
  end, and when the app is closed from the switcher.

  `state` is what the system says now. `notAsked` shows the button that leads
  to the system prompt. `denied` and `limited` cannot be fixed by asking again:
  they explain it and offer "Open settings". `granted` says so and offers
  nothing. The primer never blocks: "Not now" is always there, and it says
  what stays off.
-->
<script lang="ts">
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Button from "../actions/Button.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import {
    primerCopy,
    type PrimerKind,
    type PrimerPlatform,
    type PrimerState,
    primerStateNote,
  } from "./primer.ts";

  interface Props {
    kind: PrimerKind;
    platform: PrimerPlatform;
    state?: PrimerState;
    /** The button before the system prompt. */
    onContinue: () => void;
    onOpenSettings?: (() => void) | undefined;
    /** "Not now". Without it the primer has no skip (when the next screen needs it). */
    onSkip?: (() => void) | undefined;
    /** The screen shows its own title: keep the heading for screen readers only. */
    hideTitle?: boolean;
  }

  const { kind, platform, state = "notAsked", onContinue, onOpenSettings, onSkip, hideTitle = false }: Props = $props();

  const uid = $props.id();
  const copy = $derived(primerCopy(kind, platform));
  const note = $derived(primerStateNote(state, platform));
  const ctaKey = $derived(
    kind === "pwaInstall" && copy.prompts
      ? "primer.cta.install"
      : copy.prompts
      ? "primer.cta.continue"
      : "primer.cta.gotIt",
  );
  const needsSettings = $derived(state === "denied" || state === "limited");
</script>

<section class="primer" aria-labelledby="{uid}-title" data-kind={kind} data-state={state}>
  <span class="icon"><Icon name={copy.icon} size="xl" container="hexagon" /></span>
  {#if hideTitle}
    <VisuallyHidden as="div"><Heading msg={{ key: copy.head }} level={2} id="{uid}-title" /></VisuallyHidden>
  {:else}
    <Heading msg={{ key: copy.head }} level={2} id="{uid}-title" />
  {/if}
  <Text msg={{ key: copy.why }} role="body" as="p" />

  {#if copy.points.length > 0}
    <ul class="points">
      {#each copy.points as point (point)}
        <li>
          <span class="tick"><Icon name="ui.check" size="sm" /></span>
          <Text msg={{ key: point }} role="callout" />
        </li>
      {/each}
    </ul>
  {/if}

  {#if state === "granted"}
    <Banner tone="success" title={{ key: "primer.granted" }} />
  {:else}
    {#if note !== undefined}
      <Banner tone="warning" title={{ key: state === "denied" ? "primer.state.denied" : "primer.state.limited" }} body={{ key: note }} />
    {/if}
    <span class="actions">
      {#if needsSettings && onOpenSettings !== undefined}
        <Button label={{ key: "primer.cta.settings" }} variant="primary" onPress={onOpenSettings} />
      {/if}
      {#if !needsSettings || kind === "locationRun"}
        <Button label={{ key: ctaKey }} variant="primary" onPress={onContinue} />
      {/if}
      {#if onSkip !== undefined && copy.prompts}
        <Button label={{ key: "primer.cta.notNow" }} variant="tertiary" onPress={onSkip} />
      {/if}
    </span>
    {#if onSkip !== undefined && copy.prompts}
      <Text msg={{ key: "primer.skip" }} role="caption" tone="secondary" as="p" />
    {/if}
  {/if}
</section>

<style>
  .primer {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-300);
    inline-size: 100%;
    max-inline-size: 28rem;
    container-type: inline-size;
  }

  .icon {
    display: inline-flex;
    color: var(--wp-accent);
  }

  .points {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .points li {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-200);
  }

  /* The check is centred on the first line of its text. */
  .tick {
    display: inline-flex;
    flex: none;
    align-items: center;
    block-size: var(--wp-type-callout-line);
  }

  .actions {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  /* On a phone the buttons fill the width, one under the other. The prompt
     is 28rem wide at most, so anything narrower is a phone. */
  @container (width < 28rem) {
    .actions {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      align-self: stretch;
    }
  }
</style>
