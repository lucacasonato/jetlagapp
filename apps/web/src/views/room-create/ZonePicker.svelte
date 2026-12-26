<!--
  Which of two readings of a wall time that happens twice is meant (03 §4.2).
  The host has to pick: nothing is chosen for them.
-->
<script lang="ts">
  import { RadioGroup, type TextContent } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import type { Which, ZoneChoice } from "./types.ts";

  interface Props {
    label: TextContent;
    choice: ZoneChoice;
    onChange: (which: Which) => void;
  }

  const { label, choice, onChange }: Props = $props();
</script>

<RadioGroup
  {label}
  value={choice.chosen}
  options={[
    {
      value: "earlier",
      label: ref("rooms.create.day.choiceEarlier", { offset: choice.earlier.offset }),
    },
    {
      value: "later",
      label: ref("rooms.create.day.choiceLater", { offset: choice.later.offset }),
    },
  ]}
  onChange={(value) => onChange(value as Which)}
/>
