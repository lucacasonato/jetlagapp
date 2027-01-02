<!--
  Story harness for PickList: a few stations, and what was chosen is shown for
  the tests. `near` sorts them by a distance shown at the end of each line;
  `grouped` lists them under headings with icons.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import PickList from "./PickList.svelte";
  import type { PickGroup, PickOption } from "./pick.ts";

  interface Props {
    loading?: boolean;
    hints?: boolean;
    empty?: boolean;
    near?: boolean;
    grouped?: boolean;
  }

  const { loading = false, hints = false, empty = false, near = false, grouped = false }: Props = $props();

  const NAMES = [
    "Monaco-Ville",
    "La Condamine",
    "Fontvieille",
    "Larvotto",
    "Monte-Carlo",
    "Saint-Roman",
    "Moneghetti",
    "Les Révoires",
  ];
  const METRES = [1200, 450, 2600, 800, 300, 1900, 700, 3100];
  const GROUPS: readonly PickGroup[] = [
    { id: "matching", label: value("Matching"), icon: "category.matching" },
    { id: "radar", label: value("Radar"), icon: "category.radar" },
  ];

  const options = $derived<PickOption[]>(
    empty ? [] : NAMES.map((name, index) => ({
      value: `s-${index}`,
      label: name,
      ...(hints && index === 0 ? { hint: value("Your own hiding zone") } : {}),
      ...(near ? { trailing: value(`${(METRES[index]! / 1000).toFixed(1)} km`) } : {}),
      ...(grouped ? { group: GROUPS[index % 2]! } : {}),
    })).sort((a, b) => (near ? METRES[Number(a.value.slice(2))]! - METRES[Number(b.value.slice(2))]! : 0)),
  );

  let picked = $state<string | undefined>(undefined);
</script>

<Stack gap="300">
  <PickList label={value("Station")} {options} {loading} bind:value={picked} />
  <span data-testid="picked"><Text msg={value(picked ?? "none")} role="footnote" tone="secondary" numeric /></span>
</Stack>
