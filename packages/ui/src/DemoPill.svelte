<!--
  Demo component that proves the gallery setup (DS-02). It reads tokens only
  and takes its text from the locale context. Real components start in DS-03.
-->
<script lang="ts">
  import { getLocaleContext } from "./locale-context.ts";

  interface Props {
    variant?: "filled" | "tinted";
    disabled?: boolean;
    onPress?: (() => void) | undefined;
  }

  const { variant = "filled", disabled = false, onPress }: Props = $props();

  const locale = getLocaleContext();
</script>

<div class="demo">
  <button type="button" class="pill {variant}" {disabled} onclick={onPress}>
    {locale.t("demo.pill.label")}
  </button>
  <p class="hint">{locale.t("demo.pill.hint")}</p>
</div>

<style>
  .demo {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-200);
    max-inline-size: 100%;
  }

  .pill {
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-600);
    border: 0;
    border-radius: var(--wp-radius-button);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }

  .pill:active:not(:disabled) {
    border-radius: var(--wp-radius-button-pressed);
  }

  .pill:focus-visible {
    outline: 3px solid var(--wp-accent);
    outline-offset: 2px;
  }

  .filled {
    background: var(--wp-accent);
    color: var(--wp-on-accent);
  }

  .tinted {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .pill:disabled {
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  .hint {
    margin: 0;
    color: var(--wp-sys-text-secondary);
  }
</style>
