<!--
  The Material navigation rail (04 §5.3): `Sidebar` in its narrow variant.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { TextContent } from "../msg.ts";
  import Sidebar from "./Sidebar.svelte";
  import type { NavItem } from "./types.ts";

  interface Props {
    items: readonly NavItem[];
    value?: string | undefined;
    label?: TextContent | undefined;
    header?: Snippet | undefined;
    onChange?: ((id: string) => void) | undefined;
    onReselect?: ((id: string) => void) | undefined;
  }

  const props: Props = $props();
</script>

<Sidebar {...props} variant="rail" />
