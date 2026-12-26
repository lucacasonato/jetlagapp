<!--
  The magic link of the sign-in email (controller; 05 §5.3). Opening the link
  only looks the challenge up. In the browser that asked for the code it
  finishes the sign-in. Anywhere else it asks first, so a link that was
  forwarded cannot sign in whoever asked for it.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { failureMessage } from "#lib/controllers/failure.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import { type Outcome, pathAfterSignIn } from "#lib/controllers/sign-in.ts";
  import { catalog } from "#lib/messages.ts";
  import Screen from "#lib/Screen.svelte";
  import SignInStatusView from "../../../../../views/SignInStatusView.svelte";

  const { app } = getAppContext();
  const flow = app.signIn;

  // svelte-ignore state_referenced_locally
  const token = page.params["token"] ?? "";

  let phase = $state<"working" | "confirm" | "failed">("working");
  let error = $state<ReturnType<typeof failureMessage> | undefined>();
  let challengeId = "";

  function finish(outcome: Outcome): void {
    if (outcome.kind === "signedIn") {
      void goto(
        pathAfterSignIn(outcome.arrival, () =>
          takeReturn(
            Temporal.Now.instant(),
            storageOrUndefined("sessionStorage"),
          )),
        { replaceState: true },
      );
      return;
    }
    error = failureMessage(outcome.failure, (key) => catalog.has(key));
    phase = "failed";
  }

  async function signIn(): Promise<void> {
    phase = "working";
    finish(await flow.verifyLink(challengeId, token));
  }

  onMount(() => {
    void (async () => {
      const found = await flow.lookUpLink(token);
      if (found.kind === "failed") {
        error = failureMessage(found.failure, (key) => catalog.has(key));
        phase = "failed";
        return;
      }
      challengeId = found.challengeId;
      if (found.sameDevice) await signIn();
      else phase = "confirm";
    })();
  });
</script>

<Screen id="authLink" onboarding>
  <SignInStatusView
    state={phase}
    {error}
    onConfirm={() => void signIn()}
    onCancel={() => void goto("/welcome", { replaceState: true })}
    onBack={() => void goto("/sign-in", { replaceState: true })}
  />
</Screen>
