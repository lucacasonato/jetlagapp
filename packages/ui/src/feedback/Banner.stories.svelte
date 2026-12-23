<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Banner from "./Banner.svelte";

  const { Story } = defineMeta({
    title: "Feedback/Banner",
    component: Banner,
    parameters: { status: "beta" },
    args: {
      tone: "info",
      title: displayMessages.banner.infoTitle,
      body: displayMessages.banner.infoBody,
      dismissible: true,
      urgent: false,
    },
    argTypes: {
      tone: { control: "radio", options: ["neutral", "info", "success", "warning", "danger"] },
      dismissible: { control: "boolean" },
      urgent: { control: "boolean" },
    },
  });
</script>

<Story name="Default" />

<!-- Every tone, with actions and dismiss, and a title alone. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300">
      <Banner tone="info" title={displayMessages.banner.infoTitle} body={displayMessages.banner.infoBody} />
      <Banner tone="success" title={displayMessages.banner.successTitle} dismissible />
      <Banner
        tone="warning"
        title={displayMessages.banner.warningTitle}
        body={displayMessages.banner.warningBody}
        actions={[{ label: displayMessages.action.open }]}
      />
      <Banner
        tone="danger"
        urgent
        title={displayMessages.banner.dangerTitle}
        body={displayMessages.banner.dangerBody}
        actions={[{ label: displayMessages.action.send, variant: "primary" }, { label: displayMessages.action.cancel }]}
        dismissible
      />
      <Banner tone="neutral" title={displayMessages.banner.offlineTitle} body={displayMessages.banner.offlineBody} />
    </Stack>
  {/snippet}
</Story>
