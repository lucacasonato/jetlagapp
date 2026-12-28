<!--
  Approve a code of the admin CLI (view, CLI-06): the code field, the step-up
  (passkey or email code) when the api wants a fresh sign-in, and the result.
  Props in, callbacks out; `lib/controllers/admin-approve.ts` decides `state`.

  On a phone the content is one column and the primary action stays at the
  bottom of the screen. Beside the list of settings on a wide window the page
  has its title and the actions follow the content in a card.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Card,
    CodeInput,
    EmptyState,
    Heading,
    Skeleton,
    Stack,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import ErrorFrame from "./ErrorFrame.svelte";
  import type { ApprovalState } from "./admin-approve.ts";

  interface Props {
    state: ApprovalState;
    /** Beside the list of settings: a title of its own, actions inline. */
    wide: boolean;
    /** The CLI's code as typed. */
    code?: string;
    /** The step-up code from the email. */
    emailCode?: string;
    onApprove: (code: string) => void;
    onEdited: () => void;
    onPasskey: () => void;
    onEmail: () => void;
    onVerify: (code: string) => void;
    onResend: () => void;
    onChooseAnother: () => void;
    onRestart: () => void;
    onRetry: () => void;
    /** Leaves the screen: back to the list of settings. */
    onBack: () => void;
    /** The code field, for the controller to focus. */
    codeInput?: HTMLInputElement | undefined;
  }

  let {
    state,
    wide,
    code = $bindable(""),
    emailCode = $bindable(""),
    onApprove,
    onEdited,
    onPasskey,
    onEmail,
    onVerify,
    onResend,
    onChooseAnother,
    onRestart,
    onRetry,
    onBack,
    codeInput = $bindable(),
  }: Props = $props();

  const LENGTH = 8;

  // Typing again takes the error away.
  let last = "";
  $effect(() => {
    if (code === last) return;
    last = code;
    onEdited();
  });

  const problem = $derived(state.step === "code" ? codeProblem(state) : undefined);

  function codeProblem(s: Extract<ApprovalState, { step: "code" }>): TextContent | undefined {
    switch (s.phase) {
      case "wrong":
        return s.attemptsLeft === undefined
          ? { key: "onboarding.otp.wrongPlain" }
          : { key: "onboarding.otp.wrong", params: { count: s.attemptsLeft } };
      case "expired":
        return { key: "onboarding.otp.expired" };
      case "rateLimited":
        return { key: "onboarding.otp.rateLimited" };
      default:
        return undefined;
    }
  }
</script>

{#snippet frame(body: Snippet, foot?: Snippet)}
  <div class="page" data-layout={wide ? "wide" : "narrow"}>
    {#if wide}
      <div class="title"><Heading msg={{ key: "profile.admin.title" }} level={1} /></div>
      <Card variant="elevated">
        <div class="card">
          {@render body()}
          {#if foot !== undefined}
            <div class="inline">{@render foot()}</div>
          {/if}
        </div>
      </Card>
    {:else}
      <div class="body">{@render body()}</div>
      {#if foot !== undefined}
        <div class="foot">{@render foot()}</div>
      {/if}
    {/if}
  </div>
{/snippet}

<div class="admin" data-testid="admin-approve" data-step={state.step}>
  {#if state.step === "checking"}
    <Stack gap="300" padding="400">
      <Skeleton shape="card" label={{ key: "common.state.loading" }} />
    </Stack>
  {:else if state.step === "checkFailed"}
    <ErrorFrame title={{ key: "profile.error.title" }} body={{ key: "profile.error.body" }} {onRetry} />
  {:else if state.step === "notAdmin"}
    {#snippet notAdmin()}
      <EmptyState
        variant="locked"
        title={{ key: "profile.admin.notAdminTitle" }}
        body={{ key: "profile.admin.notAdminBody" }}
      />
    {/snippet}
    {#snippet notAdminFoot()}
      <Button
        label={{ key: "profile.admin.backToProfile" }}
        variant="secondary"
        size="lg"
        fullWidth
        onPress={onBack}
      />
    {/snippet}
    {@render frame(notAdmin, notAdminFoot)}
  {:else if state.step === "enter"}
    {#snippet enterBody()}
      <Stack gap="400">
        <Text msg={{ key: "profile.admin.intro" }} role="body" as="p" />
        <div data-testid="admin-code">
          <CodeInput
            label={{ key: "profile.admin.codeLabel" }}
            bind:value={code}
            bind:element={codeInput}
            length={LENGTH}
            group={4}
            charset="alnum"
            status={state.status}
            error={state.error}
            onComplete={onApprove}
          />
        </div>
      </Stack>
    {/snippet}
    {#snippet enterFoot()}
      <Button
        label={{ key: "profile.admin.approve" }}
        size="lg"
        fullWidth
        disabled={code.length !== LENGTH}
        loading={state.status === "verifying"}
        onPress={() => onApprove(code)}
      />
    {/snippet}
    {@render frame(enterBody, enterFoot)}
  {:else if state.step === "stepUp"}
    {#snippet stepUpBody()}
      <Stack gap="300">
        <Heading msg={{ key: "profile.admin.stepUpTitle" }} level={2} />
        <Text msg={{ key: "profile.admin.stepUpBody" }} role="body" as="p" />
        {#if state.error !== undefined}
          <Banner tone="danger" title={state.error} />
        {:else if state.notice !== undefined}
          <Banner tone="info" title={state.notice} />
        {/if}
      </Stack>
    {/snippet}
    {#snippet stepUpFoot()}
      {#if state.passkeys}
        <Button
          label={{ key: "profile.admin.usePasskey" }}
          icon="auth.key"
          size="lg"
          fullWidth
          loading={state.busy === "passkey"}
          disabled={state.busy === "email"}
          onPress={onPasskey}
        />
      {/if}
      <Button
        label={{ key: "profile.admin.useEmail" }}
        icon="auth.mail"
        variant={state.passkeys ? "secondary" : "primary"}
        size="lg"
        fullWidth
        loading={state.busy === "email"}
        disabled={state.busy === "passkey"}
        onPress={onEmail}
      />
      <Button
        label={{ key: "common.action.cancel" }}
        variant="ghost"
        fullWidth
        disabled={state.busy !== undefined}
        onPress={onRestart}
      />
    {/snippet}
    {@render frame(stepUpBody, stepUpFoot)}
  {:else if state.step === "code"}
    {#snippet codeBody()}
      <Stack gap="400">
        <Heading msg={{ key: "profile.admin.stepUpTitle" }} level={2} />
        <Text msg={{ key: "profile.admin.codeSent", params: { email: state.email } }} role="body" as="p" />
        {#if state.error !== undefined}
          <Banner tone="danger" title={state.error} />
        {:else if state.resendNotice !== undefined}
          <Banner tone="info" title={state.resendNotice} />
        {/if}
        <div data-testid="admin-email-code">
          <CodeInput
            label={{ key: "profile.admin.emailCodeLabel" }}
            bind:value={emailCode}
            length={6}
            charset="digits"
            status={state.phase === "verifying" ? "verifying" : problem === undefined ? "idle" : "error"}
            error={problem}
            onComplete={onVerify}
          />
        </div>
      </Stack>
    {/snippet}
    {#snippet codeFoot()}
      <Button
        label={{ key: "profile.admin.confirm" }}
        size="lg"
        fullWidth
        disabled={emailCode.length !== 6}
        loading={state.phase === "verifying"}
        onPress={() => onVerify(emailCode)}
      />
      <Button
        label={{ key: "profile.admin.resend" }}
        variant="secondary"
        fullWidth
        disabled={state.phase === "verifying"}
        onPress={onResend}
      />
      <Button
        label={{ key: "profile.admin.chooseAnother" }}
        variant="ghost"
        fullWidth
        disabled={state.phase === "verifying"}
        onPress={onChooseAnother}
      />
    {/snippet}
    {@render frame(codeBody, codeFoot)}
  {:else if state.step === "approved"}
    {#snippet approvedBody()}
      <div role="status">
        <EmptyState
          icon="ui.success"
          title={{ key: "profile.admin.approvedTitle" }}
          body={{ key: "profile.admin.approvedBody", params: { code: state.code } }}
        />
      </div>
    {/snippet}
    {#snippet approvedFoot()}
      <Button
        label={{ key: "profile.admin.another" }}
        variant="secondary"
        size="lg"
        fullWidth
        onPress={onRestart}
      />
    {/snippet}
    {@render frame(approvedBody, approvedFoot)}
  {/if}
</div>

<style>
  .admin {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 100%;
  }

  .page[data-layout="narrow"] {
    display: flex;
    flex: 1;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 36rem;
    margin-inline: auto;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-400);
  }

  /* The primary action stays at the bottom of the screen, in reach. */
  .foot {
    position: sticky;
    inset-block-end: 0;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-400) var(--wp-space-400);
    background: var(--wp-sys-surface-base);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .page[data-layout="wide"] {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
    box-sizing: border-box;
    inline-size: 100%;
    padding-block: var(--wp-space-600);
  }

  /* As tall as the avatar beside it in the list, like the other pages. */
  .title {
    display: flex;
    align-items: center;
    min-block-size: 3.5rem;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    padding: var(--wp-space-600);
  }

  /* The actions fill the card, as they fill the screen on a phone. */
  .inline {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
