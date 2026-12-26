<!--
  A14 Permission primer (view): the explanation before a system prompt, in a
  sheet. `PermissionPrimer` has the copy and the buttons; this puts it where it
  appears and passes the callbacks through. Closing the sheet is "Not now".
-->
<script lang="ts">
  import { PermissionPrimer, Sheet, type TextContent } from "@jetlag/ui";

  type Kind = "locationWhileUsing" | "locationRun" | "notifications" | "camera" | "motion" | "pwaInstall";
  type Platform = "ios" | "android" | "web";
  type PermissionState = "notAsked" | "denied" | "limited" | "granted";

  interface Props {
    kind: Kind;
    platform: Platform;
    state: PermissionState;
    /** The sheet title: the primer's own heading. */
    title: TextContent;
    onContinue: () => void;
    onOpenSettings?: (() => void) | undefined;
    onSkip: () => void;
  }

  const { kind, platform, state, title, onContinue, onOpenSettings, onSkip }: Props = $props();
</script>

<Sheet open size="fit" {title} onDismiss={onSkip}>
  <div class="primer">
    <PermissionPrimer {kind} {platform} {state} {onContinue} {onOpenSettings} {onSkip} />
  </div>
</Sheet>

<style>
  /* The sheet's header already says it. TODO(DS): a `hideTitle` prop on
     PermissionPrimer; until then its heading is kept for screen readers only. */
  .primer :global(h2) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
