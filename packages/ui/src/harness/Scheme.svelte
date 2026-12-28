<!--
  Story harness: tells its content whether the page is dark (the toolbar's
  theme, or the system's for `system`), so a story can show only what is
  allowed on that background. Full width, so its content can fill it.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { getThemeContext } from "../context/theme.ts";

  interface Props {
    children: Snippet<[boolean]>;
  }

  const { children }: Props = $props();

  const theme = getThemeContext();
  const systemDark = new MediaQuery("prefers-color-scheme: dark", false);
  const dark = $derived(theme.theme === "dark" || (theme.theme === "system" && systemDark.current));
</script>

<div class="scheme" data-testid="scheme" data-dark={dark}>
  {@render children(dark)}
</div>

<style>
  .scheme {
    inline-size: 100%;
    max-inline-size: 26rem;
  }
</style>
