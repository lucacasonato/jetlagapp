<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import ErrorState from "./ErrorState.svelte";

  const { Story } = defineMeta({
    title: "Feedback/ErrorState",
    component: ErrorState,
    parameters: { status: "beta" },
    args: {
      title: displayMessages.error.title,
      body: displayMessages.error.body,
      details: displayMessages.error.details,
      busy: false,
      onRetry: () => {},
    },
    argTypes: { busy: { control: "boolean" } },
  });
</script>

<Story name="Default" />

<Story name="Retrying">
  {#snippet template()}
    <ErrorState
      title={displayMessages.error.title}
      body={displayMessages.error.body}
      busy
      onRetry={() => {}}
    />
  {/snippet}
</Story>
