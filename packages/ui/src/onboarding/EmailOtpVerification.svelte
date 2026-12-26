<!--
  Verifies an email address before the account can be used (04 §5.4; V2-7).
  It shows the address, a six-digit `CodeInput` (autofill and paste work), the
  magic-link hint, and its actions under them: a resend button that counts
  down its cooldown in its label ("Send a new code in 0:30", on
  `resendAvailableAt`, server time), "Open mail app" and a way to change the
  address. The address is bold and wraps only after the @. The actions fill the width, so their
  labels sit centred and nothing hangs out of the content edge. With `fill` the
  component takes the height it is given and the actions sit at its bottom, as
  on a phone screen. The server decides every outcome: the component reports
  the code and shows the `state` it is given. There is no time pressure beyond
  the code's own expiry, and errors are read out.

  States: `awaiting`, `verifying`, `wrong` (with tries left when known),
  `expired`, `rateLimited` and `verified`. `resendNotice` says why the last
  resend did not go out (a limit on sending: move `resendAvailableAt` to when
  it works again and the button counts down to it). It is a limit, not a
  failure, so it is in the warning tone. Needs a ClockProvider.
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
  import ControlGlyph from "../inputs/ControlGlyph.svelte";
  import type { TextContent, UserText } from "../msg.ts";
  import { formatCountdown } from "../time/countdown.ts";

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
    /** Why the last resend did not go out, shown with the resend button. */
    resendNotice?: TextContent | undefined;
    /** Take the height given; the actions sit at the bottom. */
    fill?: boolean;
    /** The heading is for screen readers only: the screen's title says it. */
    titleHidden?: boolean;
    /** The code field, so a screen can focus it on arrival. */
    codeInput?: HTMLInputElement | undefined;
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
    resendNotice,
    fill = false,
    titleHidden = false,
    codeInput = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();
  const look = useLook();
  const announcer = getAnnouncer();

  const uid = $props.id();
  let code = $state("");
  let last: string | undefined;
  const serverNow = $derived(fixedNow ?? clock.now());
  const waiting = $derived(
    Temporal.Instant.compare(serverNow, resendAvailableAt) < 0,
  );
  /** The address breaks only after the @: no break at its hyphens. */
  const address = $derived(
    messages.resolve(email).replaceAll("-", "\u2011").replace("@", "@\u200B"),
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

<section class="otp" aria-labelledby="{uid}-title" data-fill={fill || undefined}>
  <span class="title" data-hidden={titleHidden || undefined}>
    <Heading msg={{ key: "onboarding.otp.title" }} level={2} id="{uid}-title" />
  </span>

  {#if phase === "verified"}
    <Banner tone="success" title={{ key: "onboarding.otp.verified" }} body={{ key: "onboarding.otp.verifiedBody" }} />
  {:else}
    <Stack gap="400">
      <Text
        msg={{ key: "onboarding.otp.instruction", params: { length, email: address } }}
        role="body"
        as="p"
        breakAnywhere
      />
      <CodeInput
        label={{ key: "onboarding.otp.label" }}
        bind:value={code}
        bind:element={codeInput}
        {length}
        status={phase === "verifying" ? "verifying" : failure !== undefined ? "error" : "idle"}
        error={failure}
        disabled={phase === "rateLimited"}
        autoSubmit
        onComplete={onSubmit}
      />
      <Text msg={{ key: "onboarding.otp.magicLink" }} role="callout" tone="secondary" as="p" />
    </Stack>

    <div class="actions">
      <div aria-live="polite">
        {#if resendNotice !== undefined}
          <p class="notice">
            <ControlGlyph name="alert" />
            <Text msg={resendNotice} role="footnote" tone="warning" />
          </p>
        {/if}
      </div>
      <Button
        label={waiting
          ? {
            key: "onboarding.otp.resendIn",
            params: {
              time: formatCountdown(messages.locale, resendAvailableAt.since(serverNow)),
            },
          }
          : { key: "onboarding.otp.resend" }}
        variant="secondary"
        size="lg"
        fullWidth
        disabled={waiting}
        onPress={onResend}
      />
      {#if onOpenMail !== undefined && look.value !== "web"}
        <Button label={{ key: "onboarding.otp.openMail" }} variant="tertiary" size="lg" fullWidth onPress={onOpenMail} />
      {/if}
      <Button
        bind:element={changeAddressButton}
        label={{ key: "onboarding.otp.changeAddress" }}
        variant="tertiary"
        size="lg"
        fullWidth
        onPress={onChangeAddress}
      />
    </div>
  {/if}
</section>

<style>
  .otp {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    max-inline-size: 28rem;
  }

  .otp[data-fill] {
    flex: 1;
  }

  .title[data-hidden] {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding-block-start: var(--wp-space-200);
  }

  .otp[data-fill] .actions {
    margin-block-start: auto;
  }

  .notice {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-100);
    margin: 0 0 var(--wp-space-100);
    color: var(--wp-sys-status-warning-fg);
  }
</style>
