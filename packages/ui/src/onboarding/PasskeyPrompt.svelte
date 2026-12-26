<!--
  Explains and starts passkey creation or sign-in (04 §5.4; V2-7). `mode` is
  `create` (new account), `signIn` or `upgrade`. The system sheet is the
  platform's; this prompt is fully operable by keyboard and screen reader.

  `create` and `signIn` always offer "Use email code instead". `upgrade` is
  for someone who is already signed in (after an email sign-up, or from
  settings): the passkey is an optional extra, so it offers "Add a passkey"
  and "Not now" (`onSkip`), which carries on without one. It never offers the
  email code: that would read as a new sign-in.

  States: `idle`, `waiting` (for the system sheet), `success`, `cancelled`
  (neutral: nothing went wrong), `unsupported` (only the email route, or for
  `upgrade` only "Continue") and `error`. With `fill` the prompt takes the
  height it is given and its actions sit at the bottom, as on a phone screen.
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
    /** "Use email code instead", for `create` and `signIn`. */
    onUseEmail?: (() => void) | undefined;
    /** "Not now", for `upgrade`. */
    onSkip?: (() => void) | undefined;
    /** Take the height given; the actions sit at the bottom. */
    fill?: boolean;
  }

  const {
    mode,
    state: phase = "idle",
    onContinue,
    onUseEmail,
    onSkip,
    fill = false,
  }: Props = $props();
  const upgrade = $derived(mode === "upgrade");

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

<section class="passkey" aria-labelledby="{uid}-title" data-state={phase} data-fill={fill || undefined}>
  <span class="icon"><Icon name="auth.key" size="xl" container="hexagon" /></span>
  <Heading msg={{ key: TITLES[mode] }} level={2} id="{uid}-title" />
  <Text msg={{ key: BODIES[mode] }} role="body" as="p" />
  {#if mode !== "signIn"}
    <Text msg={{ key: "onboarding.passkey.storage" }} role="callout" tone="secondary" as="p" />
  {/if}

  {#if phase === "success"}
    <Banner tone="success" title={{ key: "onboarding.passkey.success" }} />
  {:else if phase === "unsupported"}
    <Banner tone="info" title={{ key: upgrade ? "onboarding.passkey.unsupportedUpgrade" : "onboarding.passkey.unsupported" }} />
  {:else if phase === "cancelled"}
    <Banner tone="neutral" title={{ key: "onboarding.passkey.cancelled" }} />
  {:else if phase === "error"}
    <Banner tone="danger" title={{ key: upgrade ? "onboarding.passkey.errorUpgrade" : "onboarding.passkey.error" }} />
  {/if}

  {#if phase !== "success"}
    <span class="actions">
      {#if upgrade}
        {#if phase !== "unsupported"}
          <Button
            label={{ key: "onboarding.passkey.add" }}
            icon="auth.key"
            variant="primary"
            size={fill ? "lg" : "md"}
            loading={phase === "waiting"}
            onPress={onContinue}
          />
        {/if}
        <Button
          label={{ key: phase === "unsupported" ? "onboarding.passkey.continueWithout" : "onboarding.passkey.skip" }}
          variant={phase === "unsupported" ? "primary" : fill ? "tertiary" : "secondary"}
          size={fill ? "lg" : "md"}
          disabled={phase === "waiting"}
          onPress={() => onSkip?.()}
        />
      {:else}
        {#if phase !== "unsupported"}
          <Button
            label={{ key: "onboarding.passkey.continue" }}
            icon="auth.key"
            variant="primary"
            size={fill ? "lg" : "md"}
            loading={phase === "waiting"}
            onPress={onContinue}
          />
        {/if}
        <Button
          label={{ key: "onboarding.passkey.useEmail" }}
          icon="auth.mail"
          variant={phase === "unsupported" ? "primary" : "secondary"}
          size={fill ? "lg" : "md"}
          disabled={phase === "waiting"}
          onPress={() => onUseEmail?.()}
        />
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

  .passkey[data-fill] {
    flex: 1;
  }

  /* A whole screen: the actions fill the width at the bottom. */
  .passkey[data-fill] .actions {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    align-self: stretch;
    margin-block-start: auto;
    padding-block-start: var(--wp-space-400);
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
