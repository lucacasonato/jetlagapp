<!--
  A heading with real heading semantics (04 §5.1). The level picks both the
  element (h1 to h4) and the type role.
-->
<script lang="ts">
  import type { TextContent } from "../msg.ts";
  import Text from "./Text.svelte";
  import { HEADING_ROLES, type HeadingLevel, type TextTone } from "./text-roles.ts";

  interface Props {
    msg: TextContent;
    level: HeadingLevel;
    tone?: TextTone;
    balance?: boolean;
    id?: string;
  }

  const { msg, level, tone = "primary", balance = false, id }: Props = $props();
</script>

<Text
  {msg}
  {tone}
  {balance}
  {id}
  role={HEADING_ROLES[level]}
  as={level === 1 ? "h1" : level === 2 ? "h2" : level === 3 ? "h3" : "h4"}
/>
