<!--
  A10 Profile setup (controller): the display name, prefilled when the provider
  gave one. The name goes to `PATCH /v1/me`. "Use a different account" signs
  out and goes back to Welcome.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { focusWithoutRing } from "@jetlag/ui";
  import { onMount } from "svelte";
  import { getAppContext } from "#lib/context.ts";
  import { checkName, NAME_MAX } from "#lib/controllers/account.ts";
  import { failureMessage, failureOf } from "#lib/controllers/failure.ts";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { takeReturn } from "#lib/controllers/return-to.ts";
  import { afterProfilePath } from "#lib/controllers/unlock.ts";
  import { catalog } from "#lib/messages.ts";
  import Screen from "#lib/Screen.svelte";
  import ProfileView from "../../../../views/ProfileView.svelte";

  const { app } = getAppContext();

  let name = $state("");
  let saving = $state(false);
  let field = $state<HTMLInputElement | undefined>();
  let error = $state<ReturnType<typeof failureMessage> | undefined>();

  onMount(() => {
    focusWithoutRing(field);
    // Apple and Google may have given a name already.
    void app.account.profile().then((profile) => {
      if (name === "" && profile.displayName !== null) {
        name = profile.displayName;
      }
    }).catch(() => {});
  });

  let leaving = false;
  async function otherAccount(): Promise<void> {
    if (saving || leaving) return;
    leaving = true;
    app.signIn.profileStepDone();
    await app.http.signOut();
    await goto("/welcome", { replaceState: true });
  }

  async function save(text: string): Promise<void> {
    if (saving) return;
    const check = checkName(text);
    if (check !== "ok") {
      error = check === "empty"
        ? { key: "onboarding.profile.empty" }
        : { key: "onboarding.profile.tooLong", params: { max: NAME_MAX } };
      return;
    }
    saving = true;
    error = undefined;
    try {
      await app.account.saveName(text);
    } catch (cause) {
      saving = false;
      error = failureMessage(failureOf(cause), (key) => catalog.has(key));
      return;
    }
    app.signIn.profileStepDone();
    // "Do you own the game?" (03 A11) follows, unless the person came from an
    // invite.
    await goto(
      afterProfilePath(
        takeReturn(
          Temporal.Now.instant(),
          storageOrUndefined("sessionStorage"),
        ),
      ),
      { replaceState: true },
    );
  }
</script>

<Screen id="signInProfile" onboarding>
  <ProfileView
    bind:name
    bind:element={field}
    {saving}
    {error}
    maxLength={NAME_MAX}
    onSubmit={(text) => void save(text)}
    onOtherAccount={() => void otherAccount()}
    onInput={() => (error = undefined)}
  />
</Screen>
