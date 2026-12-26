<!--
  A13b What stays locked (controller): "Got it" carries on to where the person
  was heading, "Unlock instead" starts the challenge.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { nextOf, unlockPath } from "#lib/controllers/unlock.ts";
  import Screen from "#lib/Screen.svelte";
  import SkippedView from "../../../../views/unlock/SkippedView.svelte";

  const next = nextOf(page.url.searchParams.get("next"));
</script>

<Screen id="signInSkipped" onboarding>
  <SkippedView
    onDone={() => void goto(next ?? "/", { replaceState: true })}
    onUnlock={() => void goto(unlockPath("base", next))}
  />
</Screen>
