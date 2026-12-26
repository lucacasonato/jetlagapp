<!--
  A2 Welcome (controller). Arriving from an invite link says so: the link was
  saved as the route to return to (03 §1.4).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { storageOrUndefined } from "#lib/controllers/identity.ts";
  import { peekReturn } from "#lib/controllers/return-to.ts";
  import Screen from "#lib/Screen.svelte";
  import WelcomeView from "../../../views/WelcomeView.svelte";

  const invited = (
    peekReturn(Temporal.Now.instant(), storageOrUndefined("sessionStorage")) ??
      ""
  ).startsWith("/join");
</script>

<Screen id="welcome" bar={false}>
  <WelcomeView
    {invited}
    onGetStarted={() => void goto("/sign-in")}
    onHaveAccount={() => void goto("/sign-in")}
  />
</Screen>
