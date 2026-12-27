<script lang="ts">
  import { page } from "$app/state";
  import QuestionScreen from "#lib/QuestionScreen.svelte";
  import Screen from "#lib/Screen.svelte";
</script>

<Screen id="gameQuestion">
  {#key page.params["questionId"]}
    <QuestionScreen questionId={page.params["questionId"] ?? ""} />
  {/key}
</Screen>
