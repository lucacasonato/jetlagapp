<!--
  Screens outside both shells: Welcome and the sign-in link. No tabs.
-->
<script lang="ts">
  import { StackHost } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import Boundary from "#lib/Boundary.svelte";
  import NativeTabs from "#lib/NativeTabs.svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

<NativeTabs items={[]} />
<StackHost safeBottom>
  <Boundary>
    {@render children()}
  </Boundary>
</StackHost>
