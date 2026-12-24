<!--
  Story harness for AnswerControls: holds the status, reports what the hider
  sent in a readout the interaction tests read ("yes|asserted|trickster"), and
  switches to `submitted` after a send. It is not part of the library.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import AnswerControls from "./AnswerControls.svelte";
  import type { AnswerView, LocationState, QuestionRef, SendFlags } from "./questions.ts";
  import { storyProposal, storyRef } from "./storydata.ts";

  interface Props {
    mode: "computed" | "asserted" | "trickster";
    category?: QuestionRef["category"];
    locationState?: Exclude<LocationState, "fresh">;
    withProposal?: boolean;
    hand?: { veto: boolean; randomize: boolean };
  }

  const { mode, category = "radar", locationState = "missing", withProposal = true, hand = { veto: false, randomize: false } }: Props = $props();

  // svelte-ignore state_referenced_locally
  const question = storyRef(category);
  let status = $state<"ready" | "submitting" | "submitted">("ready");
  let sent = $state("");
  let refreshes = $state(0);
  let vetoed = $state(false);

  function send(answer: AnswerView, flags: SendFlags): void {
    sent = [
      answer.kind,
      flags.asserted === true ? "asserted" : "",
      flags.tricksterOverride === true ? "trickster" : "",
    ].join("|");
    status = "submitted";
  }
</script>

<Stack gap="300">
  <AnswerControls
    {mode}
    {question}
    {locationState}
    {status}
    proposal={withProposal ? storyProposal({ kind: "yes" }) : undefined}
    mapVersion="12"
    fixAge={Temporal.Duration.from({ minutes: 6 })}
    trickster={{ usesLeft: 1, total: 3 }}
    {hand}
    confirm="none"
    onSend={send}
    onRefreshLocation={() => (refreshes += 1)}
    onVeto={() => (vetoed = true)}
    onCannotAnswer={() => (sent = "cannot")}
  />
  <p data-testid="sent"><Text msg={value(sent)} role="caption" /></p>
  <p data-testid="refreshes"><Text msg={value(String(refreshes))} role="caption" /></p>
  <p data-testid="vetoed"><Text msg={value(String(vetoed))} role="caption" /></p>
</Stack>
