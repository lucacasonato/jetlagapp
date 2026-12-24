<!--
  Story harness for ToastHost: buttons that show toasts of each kind.
-->
<script lang="ts">
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Button from "../actions/Button.svelte";
  import { getToasts } from "./toasts.ts";

  const toasts = getToasts();
  let undone = $state(false);
</script>

<Stack gap="300" align="start">
  <Button
    label={displayMessages.action.share}
    onPress={() => toasts.show({ msg: displayMessages.toast.saved, tone: "success" })}
  />
  <Button
    label={displayMessages.action.undo}
    onPress={() =>
    toasts.show({
      msg: displayMessages.toast.answerQueued,
      action: { label: displayMessages.action.undo, onPress: () => (undone = true) },
    })}
  />
  <Button
    label={displayMessages.action.delete}
    onPress={() => toasts.show({ msg: displayMessages.toast.failed, tone: "danger" })}
  />
  <span data-testid="undone" data-undone={undone}></span>
</Stack>
