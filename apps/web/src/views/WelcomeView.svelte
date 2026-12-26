<!--
  A2 Welcome (view): the first screen. The map illustration (`WelcomeMap`),
  the name, what the game is, and the two ways in. An invite link brings people
  here too, and then says so. That creating games needs the box is said once,
  quietly, under the buttons.

  On a phone the map is a panel across the top, below the status bar (whose
  colour follows the theme, not the map), and on the iOS and Android looks the
  buttons sit at the bottom of the screen. On a
  wide window the map is a panel on one side and the text and buttons are
  centred on the other.
-->
<script lang="ts">
  import { Button, Text, useLook } from "@jetlag/ui";
  import { MediaQuery } from "svelte/reactivity";
  import { WIDE_QUERY } from "./onboarding-frame.ts";
  import WelcomeMap from "./WelcomeMap.svelte";

  interface Props {
    /** The person came from an invite link. */
    invited: boolean;
    onGetStarted: () => void;
    onHaveAccount: () => void;
  }

  const { invited, onGetStarted, onHaveAccount }: Props = $props();

  const look = useLook();
  const wide = new MediaQuery(WIDE_QUERY, false);
  const layout = $derived(
    wide.current ? "split" : look.value === "web" ? "inline" : "stack",
  );
</script>

<div class="welcome" data-testid="welcome" data-layout={layout} data-look={look.value}>
  <div class="art">
    <WelcomeMap />
  </div>

  <div class="side">
    <div class="text">
      <span class="name">
        <Text msg={{ key: "common.app.name" }} role="display" as="h1" />
      </span>
      <Text
        msg={{ key: invited ? "onboarding.welcome.invitedTitle" : "onboarding.welcome.headline" }}
        role="title2"
        as="p"
        balance
      />
      <Text
        msg={{ key: invited ? "onboarding.welcome.invitedBody" : "onboarding.welcome.pitch" }}
        role="body"
        tone="secondary"
        as="p"
      />
    </div>

    <div class="actions">
      <Button
        label={{ key: "onboarding.welcome.getStarted" }}
        variant="primary"
        size="lg"
        fullWidth
        onPress={onGetStarted}
      />
      <Button
        label={{ key: "onboarding.welcome.haveAccount" }}
        variant={look.value === "web" ? "secondary" : "tertiary"}
        size="lg"
        fullWidth
        onPress={onHaveAccount}
      />
      {#if !invited}
        <Text msg={{ key: "onboarding.welcome.ownership" }} role="footnote" tone="tertiary" as="p" />
      {/if}
    </div>
  </div>
</div>

<style>
  .welcome {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-block-size: 100%;
    /* The screen pads for the status bar and the home indicator. */
    padding: var(--wp-space-200) var(--wp-space-200) 0;
  }

  .art {
    flex: none;
    block-size: clamp(14rem, 40vh, 26rem);
    overflow: hidden;
    border-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-badge-field);
  }

  .side {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-800);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 30rem;
    margin-inline: auto;
    padding: var(--wp-space-600) var(--wp-space-200);
  }

  .text {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  /* The name is the one big thing on the page. */
  .name {
    --wp-type-display-size: 3.25rem;
    --wp-type-display-line: 3.25rem;
    margin-block-end: var(--wp-space-100);
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .actions > :global(p) {
    margin-block-start: var(--wp-space-200);
    text-align: center;
  }

  /* iOS and Android on a phone: the buttons at the bottom, above the home
     indicator. */
  .welcome[data-layout="stack"] .actions {
    margin-block-start: auto;
  }

  .welcome[data-layout="stack"] .side {
    padding-block-end: var(--wp-space-400);
  }

  /* Wide: the map is a framed panel on the start side, the rest centred on
     the end side. */
  .welcome[data-layout="split"] {
    flex-direction: row;
    gap: var(--wp-space-1000);
    padding: var(--wp-space-400);
    block-size: 100%;
  }

  .welcome[data-layout="split"] .art {
    flex: 1.15 1 0;
    block-size: auto;
    min-block-size: 30rem;
    border-radius: var(--wp-radius-xl);
  }

  .welcome[data-layout="split"] .side {
    flex: 1 1 0;
    justify-content: center;
    max-inline-size: 28rem;
    margin-inline: auto;
    padding: var(--wp-space-800) var(--wp-space-400);
  }

  .welcome[data-layout="split"] .name {
    --wp-type-display-size: 4.5rem;
    --wp-type-display-line: 4.25rem;
  }

  .welcome[data-layout="split"] .actions {
    max-inline-size: 22rem;
  }

  .welcome[data-layout="split"] .actions > :global(p) {
    text-align: start;
  }
</style>
