<!--
  A11 Own the game? (controller): after the name, unless the person came from
  an invite. Yes goes to the challenge, no to the explanation. The route the
  person was heading for is carried along in the address.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { nextOf, skippedPath, unlockPath } from "#lib/controllers/unlock.ts";
  import Screen from "#lib/Screen.svelte";
  import OwnGameView from "../../../../views/unlock/OwnGameView.svelte";

  const next = nextOf(page.url.searchParams.get("next"));
</script>

<Screen id="signInOwn" onboarding>
  <OwnGameView
    onYes={() => void goto(unlockPath("base", next), { replaceState: true })}
    onNo={() => void goto(skippedPath(next), { replaceState: true })}
  />
</Screen>
