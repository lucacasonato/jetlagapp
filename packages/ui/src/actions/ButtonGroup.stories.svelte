<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Button from "./Button.svelte";
  import ButtonGroup from "./ButtonGroup.svelte";

  const { Story } = defineMeta({
    title: "Primitives/ButtonGroup",
    component: ButtonGroup,
    parameters: { status: "beta" },
    args: { orientation: "horizontal", connected: false, fill: false },
    argTypes: {
      orientation: { control: "radio", options: ["horizontal", "vertical"] },
      connected: { control: "boolean" },
      fill: { control: "boolean" },
    },
  });
</script>

{#snippet three(variant: "secondary" | "tertiary" | "primary")}
  <Button {variant} label={controlMessages.action.send} onPress={() => {}} />
  <Button {variant} label={controlMessages.action.skip} onPress={() => {}} />
  <Button {variant} label={controlMessages.action.discard} onPress={() => {}} />
{/snippet}

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, label: _label, ...props } = args}
    <ButtonGroup {...props} label={controlMessages.label.groupActions}>
      {@render three("secondary")}
    </ButtonGroup>
  {/snippet}
</Story>

<!-- Spaced, connected, a stack of actions (primary first) and a row that shares the width. -->
<Story name="Matrix">
  {#snippet template()}
    <div class="column">
      <Stack gap="600" align="stretch">
        <ButtonGroup label={controlMessages.label.groupActions}>{@render three("secondary")}</ButtonGroup>
        <ButtonGroup label={controlMessages.label.groupActions} connected>{@render three("secondary")}</ButtonGroup>
        <ButtonGroup label={controlMessages.label.groupActions} orientation="vertical" fill>
          <Button variant="primary" label={controlMessages.action.send} onPress={() => {}} />
          <Button variant="secondary" label={controlMessages.action.skip} onPress={() => {}} />
          <Button variant="tertiary" label={controlMessages.action.discard} onPress={() => {}} />
        </ButtonGroup>
        <ButtonGroup label={controlMessages.label.groupActions} fill>
          <Button variant="secondary" label={controlMessages.action.skip} onPress={() => {}} />
          <Button variant="primary" label={controlMessages.action.send} onPress={() => {}} />
        </ButtonGroup>
      </Stack>
    </div>
  {/snippet}
</Story>

<style>
  .column {
    max-inline-size: 24rem;
  }
</style>
