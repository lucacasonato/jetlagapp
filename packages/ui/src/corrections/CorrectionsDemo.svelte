<!--
  Story harness for the corrections panel: a pretend server. Approve and Reject
  close a request, the override applies it, a dispute can be settled or
  withdrawn. What was sent is logged for the tests.
-->
<script lang="ts">
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { value } from "@jetlag/fixtures/messages";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import CorrectionsPanel from "./CorrectionsPanel.svelte";
  import type { CorrectionsView, DisputeView, RequestView } from "./corrections.ts";
  import {
    storyAppliedRequest,
    storyMineRequest,
    storyOpenDispute,
    storyOpenRequest,
    storyOverrideRequest,
    storyRejectedRequest,
  } from "./storydata.ts";

  interface Props {
    /** What the list starts with. */
    scenario?: "open" | "mine" | "override" | "overrideLater" | "closed" | "empty" | "refused" | "sending";
  }

  const { scenario = "open" }: Props = $props();

  function start(): { requests: RequestView[]; disputes: DisputeView[] } {
    switch (scenario) {
      case "mine":
        return { requests: [storyMineRequest()], disputes: [] };
      case "override":
        return { requests: [storyOverrideRequest(true)], disputes: [] };
      case "overrideLater":
        return { requests: [storyOverrideRequest(false)], disputes: [] };
      case "closed":
        return {
          requests: [storyAppliedRequest(), storyAppliedRequest("host"), storyRejectedRequest()],
          disputes: [{ ...storyOpenDispute(), status: "overturned" }],
        };
      case "empty":
        return { requests: [], disputes: [] };
      default:
        return { requests: [storyOpenRequest()], disputes: [storyOpenDispute()] };
    }
  }

  // svelte-ignore state_referenced_locally
  let requests = $state<RequestView[]>(start().requests);
  // svelte-ignore state_referenced_locally
  let disputes = $state<DisputeView[]>(start().disputes);
  let log = $state<string[]>([]);
  let dismissed = $state(false);

  const view = $derived<CorrectionsView>({
    requests,
    disputes,
    pending: dismissed
      ? []
      : scenario === "refused"
      ? [{ id: "p1", kind: "proposal", waiting: false, refused: { key: "game.corrections.refused.noTarget" } }]
      : scenario === "sending"
      ? [{ id: "p1", kind: "proposal", waiting: true, refused: undefined }]
      : [],
    waiting: requests.filter((r) => r.status === "proposed" && r.canApprove).length,
  });

  const at = storyClockStart();

  function close(id: string, status: RequestView["status"], via: RequestView["via"] = null): void {
    requests = requests.map((r) =>
      r.id === id ? { ...r, status, via, canApprove: false, canReject: false, override: undefined, at } : r
    );
  }
</script>

<ClockStage start={at} scrub={false}>
  <Stack gap="400">
    <CorrectionsPanel
      {view}
      onApprove={(id) => {
        log = [...log, `approve:${id}`];
        close(id, "applied", "approvals");
      }}
      onReject={(id) => {
        log = [...log, `reject:${id}`];
        close(id, "rejected");
      }}
      onOverride={(id) => {
        log = [...log, `override:${id}`];
        close(id, "applied", "host");
      }}
      onProposeFor={(id) => (log = [...log, `propose:${id}`])}
      onWithdrawDispute={(id) => {
        log = [...log, `withdraw:${id}`];
        disputes = disputes.map((d) => d.id === id ? { ...d, status: "withdrawn" } : d);
      }}
      onDismiss={() => {
        log = [...log, "dismiss"];
        dismissed = true;
      }}
      onOpenAudit={() => (log = [...log, "audit"])}
    />
    <span data-testid="corrections-log">
      <Text msg={value(log.length === 0 ? "none" : log.join(","))} role="footnote" tone="secondary" numeric />
    </span>
  </Stack>
</ClockStage>
