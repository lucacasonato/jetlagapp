<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Counted from "../harness/Counted.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import FAB from "./FAB.svelte";

  const { Story } = defineMeta({
    title: "Primitives/FAB",
    component: FAB,
    parameters: { status: "beta" },
    args: { extended: false, size: "md" },
    argTypes: {
      extended: { control: "boolean" },
      size: { control: "radio", options: ["md", "lg"] },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { onPress: _onPress, label: _label, icon: _icon, ...props } = args}
    <Counted>
      {#snippet children(press)}
        <FAB {...props} icon="category.radar" label={fixtureMessages.action.ask} onPress={press} />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400" align="start">
      <Inline gap="400" align="center">
        <FAB icon="category.radar" label={fixtureMessages.action.ask} onPress={() => {}} />
        <FAB icon="category.radar" label={fixtureMessages.action.ask} extended onPress={() => {}} />
        <FAB icon="category.radar" label={fixtureMessages.action.ask} size="lg" onPress={() => {}} />
      </Inline>
      <Inline gap="400" align="center">
        <FAB icon="category.radar" label={fixtureMessages.action.ask} disabled onPress={() => {}} />
        <FAB
          icon="category.radar"
          label={fixtureMessages.action.ask}
          extended
          disabled
          disabledReason={fixtureMessages.reason.pending}
          onPress={() => {}}
        />
        <FAB icon="category.radar" label={fixtureMessages.action.long} extended onPress={() => {}} />
      </Inline>
    </Stack>
  {/snippet}
</Story>
