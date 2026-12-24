<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { navMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import TopBar from "./TopBar.svelte";

  const trailing = [
    { id: "search", icon: "ui.info" as const, label: navMessages.action.search, onPress: () => {} },
    { id: "more", icon: "ui.more" as const, label: navMessages.action.more, onPress: () => {} },
  ];

  const { Story } = defineMeta({
    title: "Navigation/TopBar",
    component: TopBar,
    parameters: { status: "beta" },
  });
</script>

<!-- A pushed screen: back, title with subtitle, actions. -->
<Story name="Default">
  {#snippet template()}
    <TopBar
      title={navMessages.title.detail}
      subtitle={navMessages.subtitle}
      backTitle={navMessages.backTitle}
      onBack={() => {}}
      {trailing}
    />
  {/snippet}
</Story>

<!-- Large title expanded and collapsed. The screen sets `collapsed` on scroll. -->
<Story name="LargeTitle">
  {#snippet template()}
    <Stack gap="600">
      <TopBar title={navMessages.title.questions} largeTitle {trailing} />
      <TopBar title={navMessages.title.detail} largeTitle collapsed onBack={() => {}} backTitle={navMessages.backTitle} />
    </Stack>
  {/snippet}
</Story>

<!-- A root screen with no back, a leading action, and a very long title. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="600">
      <TopBar
        title={navMessages.title.settings}
        leading={{ id: "info", icon: "ui.info", label: navMessages.action.search, onPress: () => {} }}
      />
      <TopBar title={navMessages.title.long} onBack={() => {}} {trailing} />
    </Stack>
  {/snippet}
</Story>
