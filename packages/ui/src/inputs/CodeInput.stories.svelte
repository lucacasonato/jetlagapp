<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import CodeInput from "./CodeInput.svelte";

  const { Story } = defineMeta({
    title: "Primitives/CodeInput",
    component: CodeInput,
    parameters: { status: "beta" },
    args: { length: 6, charset: "digits", autoSubmit: true, status: "idle" },
    argTypes: {
      length: { control: { type: "number", min: 4, max: 8 } },
      charset: { control: "radio", options: ["digits", "alnum"] },
      autoSubmit: { control: "boolean" },
      status: { control: "radio", options: ["idle", "error", "verifying"] },
    },
  });
</script>

<!-- Type or paste a code. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, error: _error, ...props } = args}
    <Stateful initial="">
      {#snippet children(box)}
        <CodeInput
          {...props}
          label={controlMessages.label.code}
          error={controlMessages.error.code}
          bind:value={box.value}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Room code">
  {#snippet template()}
    <Stateful initial="">
      {#snippet children(box)}
        <CodeInput label={controlMessages.label.room} length={5} charset="alnum" bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- A code printed in two groups (`ABCD-EFGH`): paste with the dash fills all cells. -->
<Story name="Grouped code">
  {#snippet template()}
    <Stateful initial="BCDFGH">
      {#snippet children(box)}
        <CodeInput label={controlMessages.label.room} length={8} group={4} charset="alnum" bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- Empty, partial, complete, error, verifying, disabled. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="500">
      <CodeInput label={controlMessages.label.code} value="" />
      <CodeInput label={controlMessages.label.code} value="123" />
      <CodeInput label={controlMessages.label.code} value="123456" />
      <CodeInput label={controlMessages.label.code} value="123456" status="error" error={controlMessages.error.code} />
      <CodeInput label={controlMessages.label.code} value="123456" status="verifying" />
      <CodeInput label={controlMessages.label.code} value="12" disabled />
    </Stack>
  {/snippet}
</Story>
