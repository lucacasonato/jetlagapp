<script lang="ts">
  import { page } from "$app/state";
  import RuleChapterScreen from "#lib/RuleChapterScreen.svelte";
</script>

{#key page.params["slug"]}
  <RuleChapterScreen slug={page.params["slug"] ?? ""} />
{/key}
