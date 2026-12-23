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

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="500" align="start">
      <ButtonGroup label={controlMessages.label.groupActions}>{@render three("secondary")}</ButtonGroup>
      <ButtonGroup label={controlMessages.label.groupActions} connected>{@render three("secondary")}</ButtonGroup>
      <ButtonGroup label={controlMessages.label.groupActions} connected orientation="vertical">
        {@render three("primary")}
      </ButtonGroup>
      <ButtonGroup label={controlMessages.label.groupActions} fill>{@render three("tertiary")}</ButtonGroup>
    </Stack>
  {/snippet}
</Story>
