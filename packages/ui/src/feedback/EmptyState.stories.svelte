<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import EmptyState from "./EmptyState.svelte";

  const { Story } = defineMeta({
    title: "Feedback/EmptyState",
    component: EmptyState,
    parameters: { status: "beta" },
    args: {
      variant: "empty",
      title: displayMessages.empty.title,
      body: displayMessages.empty.body,
    },
    argTypes: { variant: { control: "radio", options: ["empty", "locked"] } },
  });
</script>

<Story name="Default" />

<!-- Empty with an icon and an action, and locked with the reason, "Unlock" and "Why?". -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="800">
      <EmptyState title={displayMessages.empty.title} />
      <EmptyState
        icon="category.radar"
        title={displayMessages.empty.title}
        body={displayMessages.empty.body}
        action={{ label: displayMessages.action.open }}
      />
      <EmptyState
        variant="locked"
        title={displayMessages.locked.title}
        body={displayMessages.locked.body}
        action={{ label: displayMessages.action.unlock }}
        onWhy={() => {}}
      />
    </Stack>
  {/snippet}
</Story>
