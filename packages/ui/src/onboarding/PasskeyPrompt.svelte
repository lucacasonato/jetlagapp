<!--
  Explains and starts passkey creation or sign-in (04 §5.4; V2-7). `mode` is
  `create` (new account), `signIn` or `upgrade` (offered after an email
  sign-up, skippable, offered again in settings). The system sheet is the
  platform's; this prompt is fully operable by keyboard and screen reader and
  always offers "Use email code instead".

  States: `idle`, `waiting` (for the system sheet), `success`, `cancelled`
  (neutral: nothing went wrong), `unsupported` (only the email route is
  offered) and `error`. The copy never names a password manager.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";

  interface Props {
    mode: "create" | "signIn" | "upgrade";
    state?: "idle" | "waiting" | "success" | "cancelled" | "unsupported" | "error";
    onContinue: () => void;
    onUseEmail: () => void;
    /** "Not now", for `upgrade`. */
    onSkip?: (() => void) | undefined;
  }

  const { mode, state: phase = "idle", onContinue, onUseEmail, onSkip }: Props = $props();

  const uid = $props.id();
  const announcer = getAnnouncer();
  const TITLES = {
    create: "onboarding.passkey.title.create",
    signIn: "onboarding.passkey.title.signIn",
    upgrade: "onboarding.passkey.title.upgrade",
  } as const;
  const BODIES = {
    create: "onboarding.passkey.body.create",
    signIn: "onboarding.passkey.body.signIn",
    upgrade: "onboarding.passkey.body.upgrade",
  } as const;

  let last: string | undefined;
  $effect(() => {
    const was = last;
    last = phase;
    if (was === undefined || phase === was) return;
    if (phase === "success") announcer.announce({ key: "onboarding.passkey.success" });
    if (phase === "waiting") announcer.announce({ key: "onboarding.passkey.waiting" });
  });
</script>

<section class="passkey" aria-labelledby="{uid}-title" data-state={phase}>
  <span class="icon"><Icon name="auth.key" size="xl" container="hexagon" /></span>
  <Heading msg={{ key: TITLES[mode] }} level={2} id="{uid}-title" />
  <Text msg={{ key: BODIES[mode] }} role="body" as="p" />
  {#if mode !== "signIn"}
    <Text msg={{ key: "onboarding.passkey.storage" }} role="callout" tone="secondary" as="p" />
  {/if}

  {#if phase === "success"}
    <Banner tone="success" title={{ key: "onboarding.passkey.success" }} />
  {:else if phase === "unsupported"}
    <Banner tone="info" title={{ key: "onboarding.passkey.unsupported" }} />
  {:else if phase === "cancelled"}
    <Banner tone="neutral" title={{ key: "onboarding.passkey.cancelled" }} />
  {:else if phase === "error"}
    <Banner tone="danger" title={{ key: "onboarding.passkey.error" }} />
  {/if}

  {#if phase !== "success"}
    <span class="actions">
      {#if phase !== "unsupported"}
        <Button
          label={{ key: "onboarding.passkey.continue" }}
          icon="auth.key"
          variant="primary"
          loading={phase === "waiting"}
          onPress={onContinue}
        />
      {/if}
      <Button
        label={{ key: "onboarding.passkey.useEmail" }}
        icon="auth.mail"
        variant={phase === "unsupported" ? "primary" : "secondary"}
        disabled={phase === "waiting"}
        onPress={onUseEmail}
      />
      {#if mode === "upgrade" && onSkip !== undefined}
        <Button label={{ key: "onboarding.passkey.skip" }} variant="tertiary" disabled={phase === "waiting"} onPress={onSkip} />
      {/if}
    </span>
  {/if}
</section>

<style>
  .passkey {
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
