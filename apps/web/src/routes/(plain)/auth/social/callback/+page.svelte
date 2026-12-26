<!--
  The way back from Apple or Google (controller; 05 §5.3, §17.4). The token is
  in the URL fragment: it is read and removed from the address at once.
-->
<script lang="ts">
  import { goto, replaceState } from "$app/navigation";
  import { onMount } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { failureMessage } from "#lib/controllers/failure.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import { pathAfterSignIn } from "#lib/controllers/sign-in.ts";
  import { catalog } from "#lib/messages.ts";
  import Screen from "#lib/Screen.svelte";
  import SignInStatusView from "../../../../../views/SignInStatusView.svelte";

  const { app } = getAppContext();

  let phase = $state<"working" | "failed">("working");
  let error = $state<ReturnType<typeof failureMessage> | undefined>();

  onMount(() => {
    const hash = location.hash;
    // The provider's answer must not stay in the address bar or the history.
    replaceState(location.pathname, {});
    void (async () => {
      const outcome = await app.signIn.completeRedirect(
        hash,
        Temporal.Now.instant(),
        storageOrUndefined("sessionStorage"),
      );
      switch (outcome.kind) {
        case "signedIn":
          await goto(
            pathAfterSignIn(outcome.arrival, () =>
              takeReturn(
                Temporal.Now.instant(),
                storageOrUndefined("sessionStorage"),
              )),
            { replaceState: true },
          );
          return;
        case "noEmail":
          error = { key: "onboarding.social.noEmail" };
          break;
        case "failed":
          error = outcome.failure.kind === "unknown"
            ? { key: "onboarding.social.error" }
            : failureMessage(outcome.failure, (key) => catalog.has(key));
          break;
        default:
          error = { key: "onboarding.social.error" };
      }
      phase = "failed";
    })();
  });
</script>

<Screen id="socialCallback" onboarding>
  <SignInStatusView
    state={phase}
    {error}
    onBack={() => void goto("/sign-in", { replaceState: true })}
  />
</Screen>
