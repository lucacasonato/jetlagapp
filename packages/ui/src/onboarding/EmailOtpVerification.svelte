<!--
  Verifies an email address before the account can be used (04 §5.4; V2-7).
  It shows the address, a six-digit `CodeInput` (autofill and paste work), a
  resend button that waits out its cooldown (a TimerChip on `resendAvailableAt`,
  server time), "Open mail app", the magic-link hint and a way to change the
  address. The server decides every outcome: the component reports the code
  and shows the `state` it is given. There is no time pressure beyond the
  code's own expiry, and errors are read out.

  States: `awaiting`, `verifying`, `wrong` (with tries left when known),
  `expired`, `rateLimited` and `verified`. Needs a ClockProvider.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import { requireClockContext } from "../context/clock.ts";
  import { useLook } from "../context/look.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Banner from "../feedback/Banner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import CodeInput from "../inputs/CodeInput.svelte";
  import type { UserText } from "../msg.ts";
  import TimerChip from "../time/TimerChip.svelte";

  interface Props {
    email: UserText;
    length?: number;
    resendAvailableAt: Temporal.Instant;
    state?: "awaiting" | "verifying" | "wrong" | "expired" | "rateLimited" | "verified";
    /** Tries left after a wrong code, when the server says. */
    attemptsLeft?: number | undefined;
    onSubmit: (code: string) => void;
    onResend: () => void;
    onChangeAddress: () => void;
    /** Without it, or on the web look, there is no "Open mail app". */
    onOpenMail?: (() => void) | undefined;
    /** A fixed server time instead of the clock, for pictures and tests. */
    now?: Temporal.Instant | undefined;
    /** The "Use a different address" button, so a screen can move focus to it. */
    changeAddressButton?: HTMLButtonElement | undefined;
  }

  let {
    email,
    length = 6,
    resendAvailableAt,
    state: phase = "awaiting",
    attemptsLeft,
    onSubmit,
    onResend,
    onChangeAddress,
    onOpenMail,
    now: fixedNow,
    changeAddressButton = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();
  const look = useLook();
  const announcer = getAnnouncer();

  const uid = $props.id();
  let code = $state("");
  let last: string | undefined;
  const waiting = $derived(
    Temporal.Instant.compare(fixedNow ?? clock.now(), resendAvailableAt) < 0,
  );
  const failure = $derived.by(() => {
    switch (phase) {
      case "wrong":
        return attemptsLeft === undefined
          ? { key: "onboarding.otp.wrongPlain" }
          : { key: "onboarding.otp.wrong", params: { count: attemptsLeft } };
      case "expired":
        return { key: "onboarding.otp.expired" };
      case "rateLimited":
        return { key: "onboarding.otp.rateLimited" };
      default:
        return undefined;
    }
  });

  $effect(() => {
    const was = last;
    last = phase;
    if (was === undefined || phase === was) return;
    if (phase === "verified") announcer.announce({ key: "onboarding.otp.verified" });
    if (phase === "wrong" || phase === "expired" || phase === "rateLimited") code = "";
  });
</script>

<section class="otp" aria-labelledby="{uid}-title">
  <Heading msg={{ key: "onboarding.otp.title" }} level={2} id="{uid}-title" />

  {#if phase === "verified"}
    <Banner tone="success" title={{ key: "onboarding.otp.verified" }} body={{ key: "onboarding.otp.verifiedBody" }} />
  {:else}
    <Stack gap="300">
      <Text
        msg={{ key: "onboarding.otp.instruction", params: { length, email: messages.resolve(email) } }}
        role="body"
        as="p"
        breakAnywhere
      />
      <CodeInput
        label={{ key: "onboarding.otp.label" }}
        bind:value={code}
        {length}
        status={phase === "verifying" ? "verifying" : failure !== undefined ? "error" : "idle"}
        error={failure}
        disabled={phase === "rateLimited"}
        autoSubmit
        onComplete={onSubmit}
      />
      <Text msg={{ key: "onboarding.otp.magicLink" }} role="callout" tone="secondary" as="p" />

      <span class="row">
        <Button
          label={{ key: "onboarding.otp.resend" }}
          variant="secondary"
          disabled={waiting}
          onPress={onResend}
        />
        {#if waiting}
          <TimerChip kind="cooldown" label={{ key: "onboarding.otp.resendIn" }} deadline={resendAvailableAt} now={fixedNow} calm />
        {/if}
      </span>
      <span class="row">
        {#if onOpenMail !== undefined && look.value !== "web"}
          <Button label={{ key: "onboarding.otp.openMail" }} variant="tertiary" onPress={onOpenMail} />
        {/if}
        <span class="flush">
          <Button
            bind:element={changeAddressButton}
            label={{ key: "onboarding.otp.changeAddress" }}
            variant="ghost"
            onPress={onChangeAddress}
          />
        </span>
      </span>
    </Stack>
  {/if}
</section>

<style>
  .otp {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    max-inline-size: 28rem;
  }

  .row {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
  }

  /* The text lines up with the content edge: the button's own inline
     padding hangs into the margin. */
  .flush {
    display: inline-flex;
    margin-inline-start: calc(-1 * var(--wp-space-400));
  }
</style>
