<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ProgressBar from "./ProgressBar.svelte";
  import Spinner from "./Spinner.svelte";

  const { Story } = defineMeta({
    title: "Display/Spinner",
    component: Spinner,
    parameters: { status: "beta" },
    args: { size: "md" },
    argTypes: { size: { control: "radio", options: ["sm", "md", "lg", "xl"] } },
  });
</script>

<Story name="Default" />

<!-- Every size. iOS ticks fade at each one, Android's arc grows and shrinks. -->
<Story name="Sizes">
  {#snippet template()}
    <Inline gap="400" align="center">
      {#each ["sm", "md", "lg", "xl"] as const as size (size)}
        <Spinner {size} label={displayMessages.skeleton.label} />
      {/each}
    </Inline>
  {/snippet}
</Story>

<!-- Inside buttons: the same indicator as on its own, in the button's colour. -->
<Story name="In buttons">
  {#snippet template()}
    <Stack gap="300" align="start">
      <Button label={displayMessages.action.send} variant="primary" loading onPress={() => {}} />
      <Button label={displayMessages.action.send} variant="secondary" loading onPress={() => {}} />
      <Button label={displayMessages.action.send} variant="tertiary" loading onPress={() => {}} />
      <Button label={displayMessages.action.delete} variant="destructive" loading onPress={() => {}} />
      <Button label={displayMessages.action.send} icon="ui.info" variant="primary" loading onPress={() => {}} />
    </Stack>
  {/snippet}
</Story>

<!-- The rule: a wait for a known area or page is a bar, a small inline wait is a spinner. -->
<Story name="Bar or spinner">
  {#snippet template()}
    <Stack gap="600">
      <Stack gap="200">
        <Text msg={displayMessages.skeleton.label} role="callout" tone="secondary" />
        <ProgressBar label={displayMessages.skeleton.label} />
      </Stack>
      <Inline gap="200" align="center">
        <Spinner size="sm" label={displayMessages.skeleton.label} />
        <Text msg={displayMessages.skeleton.label} role="callout" tone="secondary" />
      </Inline>
    </Stack>
  {/snippet}
</Story>
