<!--
  Admin sign-in (controller, CLI-06): approves the code that
  `deno task admin login` shows. `DeviceApproval` decides every state; this
  component wires it to the app and the view, and clears the fields when a
  step starts over.
-->
<script lang="ts">
  import { focusWithoutRing } from "@jetlag/ui";
  import { onMount, tick } from "svelte";
  import AdminApproveView from "../views/AdminApproveView.svelte";
  import { getAppContext } from "./context.ts";
  import { DeviceApproval } from "./controllers/admin-approve.ts";
  import { catalog } from "./messages.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";

  const { app, back } = getAppContext();
  const layout = getProfileLayout();

  const flow = new DeviceApproval({
    api: app.http.api,
    stepUp: app.stepUp,
    email: async () => (await app.account.profile()).email,
    has: (key) => catalog.has(key),
  });

  let view = $state.raw(flow.state);
  let code = $state("");
  let emailCode = $state("");
  let codeInput = $state<HTMLInputElement | undefined>();

  onMount(() => {
    const off = flow.onChange((next) => {
      const before = view;
      view = next;
      // A new email code, or a new code field: nothing left from the last.
      if (next.step === "code" && before.step !== "code") emailCode = "";
      if (next.step === "code" && next.phase === "wrong") emailCode = "";
      if (next.step === "enter" && before.step === "approved") code = "";
      if (next.step === "enter" && before.step !== "enter") {
        void tick().then(() => focusWithoutRing(codeInput));
      }
    });
    void flow.load();
    return () => {
      off();
      flow.dispose();
    };
  });
</script>

<Screen id="profileAdmin" bar={!layout.wide}>
  <AdminApproveView
    state={view}
    wide={layout.wide}
    bind:code
    bind:emailCode
    bind:codeInput
    onApprove={(entered) => void flow.approve(entered)}
    onEdited={() => flow.edited()}
    onPasskey={() => void flow.withPasskey()}
    onEmail={() => void flow.withEmail()}
    onVerify={(entered) => void flow.verifyCode(entered)}
    onResend={() => void flow.resend()}
    onChooseAnother={() => flow.chooseAnother()}
    onRestart={() => flow.restart()}
    onRetry={() => void flow.load()}
    onBack={() => back.pop("/profile")}
  />
</Screen>
