<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import { distanceAway } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import ChecklistItem from "./ChecklistItem.svelte";

  const { Story } = defineMeta({
    title: "Primitives/ChecklistItem",
    component: ChecklistItem,
    parameters: { status: "beta" },
    args: { status: "unchecked", required: false, disabled: false, needsEvidence: false },
    argTypes: {
      status: { control: "select", options: ["unchecked", "checked", "pass", "fail", "unknown"] },
      required: { control: "boolean" },
      disabled: { control: "boolean" },
      needsEvidence: { control: "boolean" },
    },
  });
</script>

{#snippet photo()}
  <Text msg={controlMessages.evidence.photo} role="footnote" tone="secondary" />
{/snippet}

<Story name="Default">
  {#snippet template(args)}
    {@const { label: _label, evidence: _evidence, action: _action, computed: _computed, onToggle: _onToggle, ...props } = args}
    <ChecklistItem {...props} label={controlMessages.check.photo} />
  {/snippet}
</Story>

<!-- Tick a line yourself. -->
<Story name="Checkable">
  {#snippet template()}
    <Stateful initial={false} show={(on) => (on ? "on" : "off")}>
      {#snippet children(box)}
        <ChecklistItem
          label={controlMessages.check.curse}
          status={box.value ? "checked" : "unchecked"}
          onToggle={(checked) => (box.value = checked)}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- Tickable lines next to each other: one group on iOS. -->
<Story name="Checkable list">
  {#snippet template()}
    <Stack>
      <ChecklistItem label={controlMessages.check.curse} status="checked" onToggle={() => {}} />
      <ChecklistItem label={controlMessages.check.photo} status="unchecked" required onToggle={() => {}} />
      <ChecklistItem label={controlMessages.check.long} status="unchecked" onToggle={() => {}} />
      <ChecklistItem label={controlMessages.check.photo} status="unchecked" disabled onToggle={() => {}} />
    </Stack>
  {/snippet}
</Story>

<!-- Every status, computed lines, evidence and actions. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack>
      <ChecklistItem label={controlMessages.check.photo} status="unchecked" required />
      <ChecklistItem label={controlMessages.check.photo} status="checked" onToggle={() => {}} />
      <ChecklistItem label={controlMessages.check.within} status="pass" computed={{ value: distanceAway(3200), mapVersion: "v12" }} />
      <ChecklistItem
        label={controlMessages.check.within}
        status="fail"
        computed={{ mapVersion: "v12" }}
        action={{ label: controlMessages.action.fix, onPress: () => {} }}
      />
      <ChecklistItem label={controlMessages.check.curse} status="unknown" />
      <ChecklistItem
        label={controlMessages.check.photo}
        status="unchecked"
        needsEvidence
        required
        action={{ label: controlMessages.action.submitPhoto, onPress: () => {} }}
      />
      <ChecklistItem label={controlMessages.check.photo} status="pass" evidence={photo} />
      <ChecklistItem label={controlMessages.check.long} status="fail" />
      <ChecklistItem label={controlMessages.check.photo} status="unchecked" disabled />
    </Stack>
  {/snippet}
</Story>
