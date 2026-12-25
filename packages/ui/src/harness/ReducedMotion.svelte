<!--
  Story harness: the frame's theme with motion set to reduced, so a story can
  show what the reduced-motion setting does without changing the system.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import ThemeProvider from "../providers/ThemeProvider.svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();

  const theme = getThemeContext();
</script>

<ThemeProvider
  theme={theme.theme}
  role={theme.role}
  look={theme.look}
  density={theme.density}
  dir={theme.dir}
  locale={theme.locale}
  motion="reduced"
>
  {@render children()}
</ThemeProvider>
