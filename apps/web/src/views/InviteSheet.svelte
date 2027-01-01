<!--
  The invite of a room (03 §4.3, L4): the link to share, its QR code and the
  join code. The host can make a new one, which ends the old ones. A view.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Divider,
    InviteQR,
    Sheet,
    ShareLink,
    Spinner,
    Text,
    type TextContent,
    type UserText,
  } from "@jetlag/ui";
  import type { InviteView } from "./lobby.ts";

  interface Props {
    open?: boolean;
    invite: InviteView;
    roomName: UserText;
    host: boolean;
    onCopy: (url: string) => void | Promise<void>;
    /** Without it the browser has no share sheet and there is no button. */
    onShare?: ((url: string) => void) | undefined;
    onReset: () => void;
    onRetry: () => void;
    onDismiss: () => void;
  }

  let { open = $bindable(false), invite, roomName, host, onCopy, onShare, onReset, onRetry, onDismiss }: Props =
    $props();

  const failure = $derived<TextContent | undefined>(
    invite.kind === "failed" ? invite.message : undefined,
  );
</script>

<Sheet bind:open title={{ key: "lobby.invite.sheetTitle" }} size="large" {onDismiss}>
  <div class="body" data-testid="invite-sheet">
    <div class="stack">
      {#if invite.kind === "ready"}
        <InviteQR
          url={invite.url}
          {roomName}
          code={invite.code}
          expiresAt={invite.expiresAt}
          size="lg"
        />
        <div data-testid="share-link">
          <ShareLink
            url={invite.url}
            showUrl={false}
            onCopy={() => onCopy(invite.url)}
            onShare={onShare === undefined ? undefined : () => onShare(invite.url)}
          />
        </div>
        {#if host}
          <Divider />
          <div class="reset">
            <Text msg={{ key: "lobby.invite.resetBody" }} role="callout" tone="secondary" as="p" />
            <div>
              <Button label={{ key: "lobby.invite.reset" }} variant="secondary" onPress={onReset} />
            </div>
          </div>
        {/if}
      {:else if invite.kind === "failed" && failure !== undefined}
        <Banner
          tone="danger"
          title={failure}
          actions={[{ label: { key: "common.action.retry" }, onPress: onRetry }]}
        />
      {:else}
        <div class="wait"><Spinner label={{ key: "lobby.invite.regenerating" }} /></div>
      {/if}
    </div>
  </div>
</Sheet>

<style>
  .body {
    inline-size: 100%;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    padding: var(--wp-space-400);
  }

  .reset {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }

  .wait {
    display: flex;
    justify-content: center;
    padding-block: var(--wp-space-600);
  }
</style>
