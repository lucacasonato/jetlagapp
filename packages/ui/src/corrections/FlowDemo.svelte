<!--
  Story harness for the correction sheet: the draft lives here, as the screen's
  controller would keep it. Send logs the choices for the tests.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import CorrectionFlow from "./CorrectionFlow.svelte";
  import { CLOSED_DRAFT, type ProposalDraft } from "./corrections.ts";
  import { storyKinds } from "./storydata.ts";

  interface Props {
    /** The sheet is open when the story starts. */
    open?: boolean;
    offline?: boolean;
    failed?: boolean;
    sending?: boolean;
    /** Starts with this kind chosen, on the details step. */
    kind?: ProposalDraft["kind"];
    /** Starts on the last step with the run and a reason filled in. */
    last?: boolean;
  }

  const { open = true, offline = false, failed = false, sending = false, kind, last = false }: Props = $props();

  // svelte-ignore state_referenced_locally
  let draft = $state<ProposalDraft>({
    ...CLOSED_DRAFT,
    open,
    ...(kind === undefined ? {} : { kind, step: 1 }),
    ...(last ? { step: 2, target: "run-1", reason: "The pause reached the server late." } : {}),
  });
  let log = $state<string[]>([]);

  const kinds = storyKinds();
</script>

<Stack gap="300" padding="400">
  <Button label={value("Propose correction")} onPress={() => (draft = { ...CLOSED_DRAFT, open: true })} />
  <span data-testid="flow-log">
    <Text msg={value(log.length === 0 ? "none" : log.join(","))} role="footnote" tone="secondary" numeric />
  </span>
</Stack>

<CorrectionFlow
  {draft}
  {kinds}
  {offline}
  {sending}
  failure={failed ? { key: "game.corrections.refused.noTarget" } : undefined}
  onSet={(patch) => (draft = { ...draft, ...patch })}
  onSend={() => {
    log = [
      ...log,
      [draft.kind, draft.target, draft.choice, draft.wrongInput ? "wrong" : "", draft.direction, draft.minutes, draft.reason.trim()]
        .join("/"),
    ];
    draft = { ...CLOSED_DRAFT };
  }}
  onCancel={() => (draft = { ...draft, open: false })}
/>
