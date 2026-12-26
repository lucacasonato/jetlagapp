<!--
  A6 Add a passkey (controller): offered once after an email sign-up. The
  person is already signed in. Adding one, or "Not now", carries on to the
  next step with the same account; nothing here sends a code. A device that
  cannot make one is told so and signs in with email codes.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { onDestroy } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import { pathAfterPasskey } from "#lib/controllers/sign-in.ts";
  import Screen from "#lib/Screen.svelte";
  import PasskeyStepView from "../../../../views/PasskeyStepView.svelte";

  const { app } = getAppContext();
  const flow = app.signIn;

  /** How long the confirmation stays before the next screen. */
  const SUCCESS_MS = 900;

  let phase = $state<
    "idle" | "waiting" | "success" | "cancelled" | "unsupported" | "error"
  >(flow.passkeysSupported() ? "idle" : "unsupported");
  let timer: ReturnType<typeof setTimeout> | undefined;

  function next(): void {
    void goto(
      pathAfterPasskey(
        flow.profileStepPending(),
        () =>
          takeReturn(
            Temporal.Now.instant(),
            storageOrUndefined("sessionStorage"),
          ),
      ),
      { replaceState: true },
    );
  }

  async function create(): Promise<void> {
    phase = "waiting";
    phase = await flow.createPasskey();
    if (phase === "success") timer = setTimeout(next, SUCCESS_MS);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<Screen id="signInPasskey" bar={false} onboarding>
  <PasskeyStepView
    state={phase}
    onAdd={() => void create()}
    onSkip={next}
  />
</Screen>
