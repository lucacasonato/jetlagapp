<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Counted from "../harness/Counted.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { BUTTON_SIZES, BUTTON_VARIANTS, CONFIRM_MODES } from "./button.ts";
  import Button from "./Button.svelte";

  const { Story } = defineMeta({
    title: "Primitives/Button",
    component: Button,
    parameters: { status: "beta" },
    args: { variant: "primary", size: "md", confirm: "none" },
    argTypes: {
      variant: { control: "select", options: BUTTON_VARIANTS },
      size: { control: "radio", options: BUTTON_SIZES },
      confirm: { control: "radio", options: CONFIRM_MODES },
      icon: { control: "select", options: [undefined, "category.photo", "card.curse"] },
      loading: { control: "boolean" },
      disabled: { control: "boolean" },
      fullWidth: { control: "boolean" },
    },
  });
</script>

<!-- An action. Press, or use Enter and Space. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { onPress: _onPress, ...props } = args}
    <Counted>
      {#snippet children(press)}
        <Button {...props} label={fixtureMessages.action.ask} onPress={press} />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<!-- Every variant in every state, and the sizes. Buttons keep their own width and wrap onto new rows; labels are one line. The long German label is a full-width button. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="500">
      {#each BUTTON_VARIANTS as variant (variant)}
        <Inline gap="200" align="center">
          <Button {variant} label={fixtureMessages.action.ask} onPress={() => {}} />
          <Button {variant} icon="category.photo" label={fixtureMessages.action.share} onPress={() => {}} />
          <Button {variant} loading label={fixtureMessages.action.ask} onPress={() => {}} />
          <Button {variant} disabled label={fixtureMessages.action.ask} onPress={() => {}} />
          <Button
            {variant}
            disabled
            disabledReason={fixtureMessages.reason.pending}
            label={fixtureMessages.action.ask}
            onPress={() => {}}
          />
          <Button {variant} icon="card.curse" iconPosition="end" label={fixtureMessages.action.share} onPress={() => {}} />
        </Inline>
      {/each}
      <Stack gap="200" align="start">
        {#each BUTTON_SIZES as size (size)}
          <Button {size} label={fixtureMessages.action.ask} onPress={() => {}} />
        {/each}
        <Button fullWidth label={fixtureMessages.action.ask} onPress={() => {}} />
        <Button fullWidth label={fixtureMessages.action.long} onPress={() => {}} />
      </Stack>
    </Stack>
  {/snippet}
</Story>

<!-- Two-step: the first press shows Cancel and Confirm. Hold: see HoldToConfirm. -->
<Story name="Two step">
  {#snippet template()}
    <Counted>
      {#snippet children(press)}
        <Button
          variant="destructive"
          confirm="twoStep"
          label={controlMessages.action.discard}
          onPress={press}
        />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<Story name="Disabled with a reason">
  {#snippet template()}
    <Stack gap="200" align="start">
      <Counted>
        {#snippet children(press)}
          <Button
            disabled
            disabledReason={fixtureMessages.reason.pending}
            label={fixtureMessages.action.ask}
            onPress={press}
          />
        {/snippet}
      </Counted>
      <Text msg={fixtureMessages.reason.pending} role="footnote" tone="secondary" />
    </Stack>
  {/snippet}
</Story>
