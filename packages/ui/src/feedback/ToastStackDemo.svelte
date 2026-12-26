<!--
  Story harness for ToastHost: three toasts on mount, one of them long, so
  the stack, the lane and the line breaks can be seen.
-->
<script lang="ts">
  import { displayMessages } from "@jetlag/fixtures/messages";
  import { getToasts } from "./toasts.ts";

  const toasts = getToasts();
  const HOLD = Temporal.Duration.from({ minutes: 5 });

  $effect(() => {
    toasts.show({ msg: displayMessages.toast.saved, tone: "success", duration: HOLD });
    toasts.show({
      msg: displayMessages.toast.answerQueued,
      action: { label: displayMessages.action.undo },
      duration: HOLD,
    });
    toasts.show({ msg: displayMessages.toast.failed, tone: "danger", duration: HOLD });
  });
</script>
