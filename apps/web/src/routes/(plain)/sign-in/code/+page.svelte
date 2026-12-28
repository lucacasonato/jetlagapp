<!--
  A5 Verify email code (controller). The account is not usable until a code
  (or the link in the same email) has been checked (V2-7). Without a pending
  code, for example after a reload that lost it, the way back is the email field.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { focusWithoutRing } from "@jetlag/ui";
  import { onMount } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { failureMessage } from "#lib/controllers/failure.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import { type Arrival, pathAfterSignIn } from "#lib/controllers/sign-in.ts";
  import { waitForSignInElsewhere } from "#lib/controllers/tab-sync.ts";
  import { catalog } from "#lib/messages.ts";
  import Screen from "#lib/Screen.svelte";
  import CodeView from "../../../../views/CodeView.svelte";

  const { app } = getAppContext();
  const flow = app.signIn;

  // svelte-ignore state_referenced_locally
  const start = flow.pending();
  // svelte-ignore state_referenced_locally
  let email = $state(start?.email ?? "");
  // svelte-ignore state_referenced_locally
  let resendAvailableAt = $state(
    Temporal.Instant.from(
      start?.resendAvailableAt ?? "1970-01-01T00:00:00Z",
    ),
  );
  let phase = $state<
    "awaiting" | "verifying" | "wrong" | "expired" | "rateLimited" | "verified"
  >("awaiting");
  let attemptsLeft = $state<number | undefined>();
  let error = $state<ReturnType<typeof failureMessage> | undefined>();
  let resendNotice = $state<ReturnType<typeof failureMessage> | undefined>();
  let codeInput = $state<HTMLInputElement | undefined>();
  /** The code this screen waits for; a new one replaces it. */
  let challengeId = start?.challengeId;

  onMount(() => {
    if (start === undefined) {
      void goto("/sign-in/email", { replaceState: true });
      return;
    }
    // Ready to type, and to take the code the browser or the keyboard offers.
    // The app moved the focus, so there is no focus ring.
    focusWithoutRing(codeInput);
    // The link in the same email, opened in another tab, signs this one in too.
    return waitForSignInElsewhere({
      sync: app.tabs,
      auth: app.http.auth,
      pendingGone: () => flow.pending()?.challengeId !== challengeId,
      profileStepPending: () => flow.profileStepPending(),
      window,
      document,
      arrive: (arrival) => {
        if (phase !== "verified") void proceed(arrival);
      },
    });
  });

  /** On as the sign-in says: the passkey or name step, or where it started. */
  async function proceed(arrival: Arrival): Promise<void> {
    phase = "verified";
    await goto(
      pathAfterSignIn(arrival, () =>
        takeReturn(
          Temporal.Now.instant(),
          storageOrUndefined("sessionStorage"),
        )),
      { replaceState: true },
    );
  }

  async function submit(code: string): Promise<void> {
    phase = "verifying";
    error = undefined;
    const outcome = await flow.verifyCode(code);
    switch (outcome.kind) {
      case "signedIn":
        await proceed(outcome.arrival);
        return;
      case "wrong":
        attemptsLeft = outcome.attemptsLeft;
        phase = "wrong";
        return;
      case "expired":
      case "rateLimited":
        phase = outcome.kind;
        return;
      case "failed":
        phase = "awaiting";
        error = failureMessage(outcome.failure, (key) => catalog.has(key));
        return;
    }
  }

  async function resend(): Promise<void> {
    error = undefined;
    resendNotice = undefined;
    const outcome = await flow.resend();
    if (outcome.kind === "sent") {
      challengeId = outcome.pending.challengeId;
      resendAvailableAt = Temporal.Instant.from(
        outcome.pending.resendAvailableAt,
      );
      phase = "awaiting";
    } else if (outcome.kind === "rateLimited") {
      // Said at once, and the button waits until the api allows another.
      if (outcome.retryAt !== undefined) resendAvailableAt = outcome.retryAt;
      // The button counts down to it, so the note gives no second time.
      resendNotice = outcome.retryAt === undefined
        ? { key: "onboarding.otp.resendLimitedPlain" }
        : { key: "onboarding.otp.resendLimited" };
    } else if (outcome.kind === "failed") {
      error = failureMessage(outcome.failure, (key) => catalog.has(key));
    }
  }

  function changeAddress(): void {
    flow.forgetPending();
    void goto("/sign-in/email", { replaceState: true });
  }
</script>

<Screen id="signInCode" onboarding>
  {#if start !== undefined}
    <CodeView
      {email}
      {resendAvailableAt}
      state={phase}
      {attemptsLeft}
      {error}
      {resendNotice}
      bind:codeInput
      onSubmit={(code) => void submit(code)}
      onResend={() => void resend()}
      onChangeAddress={changeAddress}
    />
  {/if}
</Screen>
