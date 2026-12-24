<!--
  Story harness for QuestionHistory: holds the filter and reports the question
  that was opened. It is not part of the library.
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ClockStage from "../time/ClockStage.svelte";
  import QuestionHistory from "./QuestionHistory.svelte";
  import type { QuestionView } from "./questions.ts";
  import { hiderQuestion, seekerQuestion, storyQuestionClock } from "./storydata.ts";

  interface Props {
    viewer: "seeker" | "hider";
  }

  const { viewer }: Props = $props();

  const make = (state: "answered" | "vetoed" | "cannotAnswer" | "notWithinReach" | "null", category: QuestionCategory, id: string, extra: { tricksterWindow?: boolean; provenance?: "asserted" } = {}): QuestionView =>
    viewer === "seeker" ? seekerQuestion(state, category, { id, ...extra }) : hiderQuestion(state, category, { id, ...extra });

  const questions: QuestionView[] = [
    make("answered", "radar", "h1"),
    make("answered", "matching", "h2", { provenance: "asserted" }),
    make("vetoed", "measuring", "h3"),
    make("answered", "radar", "h4", { tricksterWindow: true }),
    make("answered", "photo", "h5"),
    make("notWithinReach", "tentacle", "h6"),
  ];
  let filter = $state<QuestionCategory | undefined>(undefined);
  let opened = $state("");
</script>

<ClockStage start={storyQuestionClock()} scrub={false}>
  <Stack gap="300">
    <QuestionHistory {questions} {filter} onFilter={(next) => (filter = next)} onSelect={(id) => (opened = id)} now={storyQuestionClock()} />
    <p data-testid="opened"><Text msg={value(opened)} role="caption" /></p>
  </Stack>
</ClockStage>
