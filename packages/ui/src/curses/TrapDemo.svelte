<!--
  Story harness for TimeTrapList: two live traps and one that was triggered.
  The trap that was claimed is shown for the tests.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import type { ViewerRole } from "../context/game.ts";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import TimeTrapList from "./TimeTrapList.svelte";
  import type { TimeTrapView, TrapStatus } from "./traps.ts";

  interface Props {
    viewer?: ViewerRole;
    sending?: boolean;
    refused?: boolean;
    onlyTriggered?: boolean;
  }

  const { viewer = "hider", sending = false, refused = false, onlyTriggered = false }: Props = $props();

  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
  const traps = $derived<TimeTrapView[]>([
    {
      id: "t-1",
      station: "Larvotto",
      value: minutes(18),
      step: minutes(6),
      interval: minutes(30),
      triggered: false,
    },
    {
      id: "t-2",
      station: "Fontvieille",
      value: minutes(0),
      step: minutes(6),
      interval: minutes(30),
      triggered: false,
    },
    {
      id: "t-3",
      station: "Monaco-Ville",
      value: minutes(12),
      step: minutes(6),
      interval: minutes(30),
      triggered: true,
    },
  ].filter((trap) => !onlyTriggered || trap.triggered));

  const status = $derived<TrapStatus>({
    pending: sending ? ["t-1"] : [],
    refused: refused ? value("That trap is already triggered.") : undefined,
  });

  let claimed = $state<string[]>([]);
</script>

<Stack gap="300">
  <TimeTrapList {traps} {viewer} {status} onTrigger={(id) => (claimed = [...claimed, id])} />
  <span data-testid="claimed"><Text msg={value(claimed.length === 0 ? "none" : claimed.join(","))} role="footnote" tone="secondary" numeric /></span>
</Stack>
