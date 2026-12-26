<!--
  Screens outside both shells: Welcome and the sign-in link. No tabs.
-->
<script lang="ts">
  import { StackHost } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import Boundary from "#lib/Boundary.svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

<StackHost safeBottom>
  <Boundary>
    {@render children()}
  </Boundary>
</StackHost>
