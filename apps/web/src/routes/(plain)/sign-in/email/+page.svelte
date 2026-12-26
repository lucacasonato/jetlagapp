<!--
  A4 Email (controller). The field offers the browser's passkey autofill: while
  the screen is open, a passkey chosen there signs in without a code.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { focusWithoutRing } from "@jetlag/ui";
  import { onMount } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { failureMessage } from "#lib/controllers/failure.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import { pathAfterSignIn } from "#lib/controllers/sign-in.ts";
  import { catalog } from "#lib/messages.ts";
  import Screen from "#lib/Screen.svelte";
  import EmailView from "../../../../views/EmailView.svelte";

  const { app } = getAppContext();
  const flow = app.signIn;

  // The address of a code that was not used, so "Use a different address" lands
  // on the field with it filled in.
  // svelte-ignore state_referenced_locally
  let email = $state(flow.pending()?.email ?? "");
  let sending = $state(false);
  let field = $state<HTMLInputElement | undefined>();
  let error = $state<ReturnType<typeof failureMessage> | undefined>();

  async function send(address: string): Promise<void> {
    if (sending) return;
    flow.cancelPasskey();
    sending = true;
    error = undefined;
    const outcome = await flow.sendCode(address);
    sending = false;
    if (outcome.kind === "sent") await goto("/sign-in/code");
    else if (outcome.kind === "invalid") {
      error = { key: "onboarding.email.invalid" };
    } else if (outcome.kind === "rateLimited") {
      error = outcome.wait === undefined
        ? { key: "error.rate_limit.exceeded" }
        : { key: "onboarding.email.rateLimited", params: { wait: outcome.wait } };
    } else {
      error = failureMessage(outcome.failure, (key) => catalog.has(key));
    }
  }

  onMount(() => {
    focusWithoutRing(field);
    // A passkey picked from the autofill list ends the wait with a session.
    void (async () => {
      if (!(await flow.autofillSupported())) return;
      const outcome = await flow.signInWithPasskey("autofill");
      if (outcome.kind !== "signedIn") return;
      await goto(
        pathAfterSignIn(outcome.arrival, () =>
          takeReturn(
            Temporal.Now.instant(),
            storageOrUndefined("sessionStorage"),
          )),
        { replaceState: true },
      );
    })();
    return () => flow.cancelPasskey();
  });
</script>

<Screen id="signInEmail" onboarding>
  <EmailView
    bind:email
    bind:element={field}
    {sending}
    {error}
    onSubmit={(address) => void send(address)}
    onInput={() => (error = undefined)}
  />
</Screen>
