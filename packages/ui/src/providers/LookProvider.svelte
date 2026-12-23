<!--
  Overrides the platform look for its subtree (04 §3.3, §5.1). The gallery
  wraps each triptych frame in one. In an app the look is set once, by the
  ThemeProvider. The wrapper has no box of its own.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext, setThemeContext, type Look } from "../context/theme.ts";

  interface Props {
    look: Look;
    children: Snippet;
  }

  const { look, children }: Props = $props();

  const parent = getThemeContext();

  setThemeContext({
    get theme() {
      return parent.theme;
    },
    get role() {
      return parent.role;
    },
    get look() {
      return look;
    },
    get density() {
      return parent.density;
    },
    get motion() {
      return parent.motion;
    },
    get dir() {
      return parent.dir;
    },
    get locale() {
      return parent.locale;
    },
  });
</script>

<div class="wp-look" data-look={look}>
  {@render children()}
</div>

<style>
  .wp-look {
    display: contents;
  }
</style>
