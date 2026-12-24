<!--
  Story harness for BackHandler: a button that sends a back request as the
  shell does (`handleBack`) and shows what came of it. With "unsent changes"
  on, a handler vetoes the back and counts the veto. A dialog can be opened
  to see that it closes first. The browser back key sends the same request,
  so it works while the dialog makes the buttons inert.
-->
<script lang="ts">
  import {
    fixtureMessages,
    navBackResult,
    navDirty,
    navMessages,
    navVetoes,
  } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Dialog from "../overlays/Dialog.svelte";
  import BackHandler from "./BackHandler.svelte";
  import { handleBack } from "./back.ts";

  let dirty = $state(false);
  let vetoes = $state(0);
  let result = $state("none");
  let dialog = $state(false);
</script>

<!-- The browser's back key, a stand-in for the Android back button. -->
<svelte:window
  onkeydown={(event) => {
    if (event.key === "BrowserBack") result = handleBack();
  }}
/>

<BackHandler
  enabled={dirty}
  onBack={() => {
    vetoes += 1;
    return "handled";
  }}
/>

<Stack gap="300" align="start">
  <Button
    variant="primary"
    label={navMessages.demo.sendBack}
    onPress={() => (result = handleBack())}
  />
  <Button
    variant="secondary"
    label={navMessages.demo.dirty}
    onPress={() => (dirty = !dirty)}
  />
  <Button
    variant="secondary"
    label={navMessages.demo.openDialog}
    onPress={() => (dialog = true)}
  />
  <span data-testid="result"><Text msg={navBackResult(result)} /></span>
  <span data-testid="vetoes"><Text msg={navVetoes(vetoes)} /></span>
  <span data-testid="dirty"><Text msg={navDirty(dirty ? "on" : "off")} /></span>
</Stack>

<Dialog
  bind:open={dialog}
  title={navMessages.demo.dialogTitle}
  body={fixtureMessages.text.body}
  actions={[{ label: navMessages.demo.dialogClose, cancel: true }]}
/>
