<!--
  Story harness: what the messages provider gives a component. The default
  texts of built-in parts (`ui`), a reference resolved for the locale, and a
  reference to a key that does not exist, which shows as `{key}`.
-->
<script lang="ts">
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { MISSING_KEY } from "../stories.ts";

  const messages = getMessagesContext();
</script>

<Stack gap="200">
  <Text msg={messages.ui.loading} role="headline" as="div" />
  <Text msg={fixtureMessages.text.body} as="div" />
  <Text msg={{ key: MISSING_KEY }} tone="danger" as="div" />
</Stack>
