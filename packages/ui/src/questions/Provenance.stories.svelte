<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import AnswerProvenance from "./AnswerProvenance.svelte";
  import StaleLocationFlag from "./StaleLocationFlag.svelte";
  import { storyQuestionClock } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/AnswerProvenance",
    component: AnswerProvenance,
    parameters: { status: "beta" },
  });
</script>

<!-- Computed, asserted and human. In a Trickster window the computed and human badges become one marker, the same whether or not the hider lied. -->
<Story name="Kinds">
  {#snippet template()}
    <Stack gap="300">
      <AnswerProvenance provenance={{ kind: "computed" }} mapVersion="12" />
      <AnswerProvenance provenance={{ kind: "asserted" }} />
      <AnswerProvenance provenance={{ kind: "human" }} />
      <AnswerProvenance provenance={{ kind: "computed" }} mapVersion="12" tricksterWindow />
      <AnswerProvenance provenance={{ kind: "human" }} tricksterWindow />
      <AnswerProvenance provenance={{ kind: "asserted" }} tricksterWindow />
    </Stack>
  {/snippet}
</Story>

<!-- The hider's side: the fix behind the answer, and the "Trickster used" mark on the one override. Never given to a seeker. -->
<Story name="HiderSide">
  {#snippet template()}
    <Stack gap="300">
      <AnswerProvenance
        provenance={{ kind: "computed" }}
        mapVersion="12"
        basis={{ fix: { at: storyQuestionClock().subtract({ seconds: 8 }), accuracyM: 12 }, computedAt: storyQuestionClock() }}
      />
      <AnswerProvenance provenance={{ kind: "computed" }} mapVersion="12" tricksterWindow tricksterUsed />
    </Stack>
  {/snippet}
</Story>

<!-- The flag on an asserted answer. Seekers get the first, the hider the others. -->
<Story name="StaleLocationFlag">
  {#snippet template()}
    <Stack gap="200">
      <StaleLocationFlag reason="unavailable" />
      <StaleLocationFlag reason="stale" age={Temporal.Duration.from({ minutes: 6 })} />
      <StaleLocationFlag reason="stale" />
      <StaleLocationFlag reason="missing" />
    </Stack>
  {/snippet}
</Story>
