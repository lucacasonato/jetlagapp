<!--
  A3 Sign-in method (controller): Apple, Google and the passkey are tried here,
  email goes on to its own screen.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { socialProviderOrder } from "@jetlag/ui";
  import { getAppContext } from "#lib/context.ts";
  import { failureMessage, isCode } from "#lib/controllers/failure.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import {
    type Outcome,
    type PasskeyOutcome,
    pathAfterSignIn,
    type SocialOutcome,
  } from "#lib/controllers/sign-in.ts";
  import { catalog } from "#lib/messages.ts";
  import Screen from "#lib/Screen.svelte";
  import SignInMethodsView from "../../../views/SignInMethodsView.svelte";

  const { app } = getAppContext();
  const flow = app.signIn;

  const offered = flow.socialProviders();
  const providers = socialProviderOrder(app.look).filter((provider) =>
    offered.includes(provider)
  );
  const passkey = flow.passkeysSupported();

  let busy = $state<"apple" | "google" | "passkey" | undefined>();
  let failed = $state<"apple" | "google" | undefined>();
  let error = $state<ReturnType<typeof failureMessage> | undefined>();

  function arrive(
    outcome: Outcome | SocialOutcome | PasskeyOutcome,
    provider?: "apple" | "google",
  ): void {
    switch (outcome.kind) {
      case "signedIn":
        void goto(
          pathAfterSignIn(outcome.arrival, () =>
            takeReturn(
              Temporal.Now.instant(),
              storageOrUndefined("sessionStorage"),
            )),
          { replaceState: true },
        );
        return;
      case "redirected":
        // The page is leaving for the provider: stay busy until it does.
        return;
      case "noEmail":
        error = { key: "onboarding.social.noEmail" };
        break;
      case "failed": {
        const generic = outcome.failure.kind === "unknown" ||
          isCode(outcome.failure, "auth.identity_invalid");
        // A provider's button says "Sign-in failed" itself; the banner is for
        // reasons that tell the person something more.
        if (provider !== undefined && generic) failed = provider;
        else {
          error = failureMessage(outcome.failure, (key) => catalog.has(key));
        }
        break;
      }
      case "cancelled":
      case "unsupported":
        break;
    }
    busy = undefined;
  }

  async function withProvider(provider: "apple" | "google"): Promise<void> {
    busy = provider;
    error = undefined;
    failed = undefined;
    arrive(await flow.signInWithSocial(provider), provider);
  }

  async function withPasskey(): Promise<void> {
    busy = "passkey";
    error = undefined;
    failed = undefined;
    arrive(await flow.signInWithPasskey("modal"));
  }
</script>

<Screen id="signIn" onboarding>
  <SignInMethodsView
    {providers}
    {passkey}
    {busy}
    {error}
    {failed}
    onProvider={(provider) => void withProvider(provider)}
    onPasskey={() => void withPasskey()}
    onEmail={() => void goto("/sign-in/email")}
  />
</Screen>
