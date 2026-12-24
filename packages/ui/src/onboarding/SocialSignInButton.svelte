<!--
  The Apple and Google sign-in buttons (04 §5.4; V2-7). The label comes from
  the catalog ("Sign in with Apple"), because each provider fixes its wording.
  `variant` is the provider's own style: Apple black, white or outline; Google
  light, dark or neutral. Apple's and Google's button rules override the brand
  look here, so the radius and the type stay the same in every look.

  The provider logos are not drawn yet: they are the providers' artwork and
  have to be added from their kits (SCR-01). States: default, `loading` (busy,
  presses ignored) and `error` (the message under the button).
-->
<script lang="ts">
  import Spinner from "../display/Spinner.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";

  type Variant = "black" | "white" | "outline" | "light" | "dark" | "neutral";

  interface Props {
    provider: "apple" | "google";
    variant?: Variant;
    loading?: boolean;
    error?: boolean;
    onPress: () => void;
  }

  const { provider, variant, loading = false, error = false, onPress }: Props = $props();

  const label = $derived({
    key: provider === "apple" ? "onboarding.social.apple" : "onboarding.social.google",
  });
  const style = $derived<Variant>(variant ?? (provider === "apple" ? "black" : "light"));
</script>

<span class="social">
  <span class="button" data-variant={style} data-provider={provider}>
    <Pressable {onPress} label={label} busy={loading} disabled={loading} radius="inherit">
      <span class="face">
        {#if loading}<Spinner size="sm" />{/if}
        <Text msg={label} role="button" tone="inherit" />
      </span>
    </Pressable>
  </span>
  {#if error}
    <span role="alert"><Text msg={{ key: "onboarding.social.error" }} role="caption" tone="danger" /></span>
  {/if}
</span>

<style>
  .social {
    display: inline-flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .button {
    --wp-pressable-fg: currentColor;
    display: inline-flex;
    min-inline-size: 14rem;
    border-radius: var(--wp-radius-sm);
    border: var(--wp-border-frame-chip) solid transparent;
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
  }

  .button > :global(.pressable) {
    flex: 1;
    justify-content: center;
  }

  .button[data-variant="white"],
  .button[data-variant="light"] {
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    border-color: var(--wp-sys-border-default);
  }

  .button[data-variant="outline"],
  .button[data-variant="neutral"] {
    background: transparent;
    color: var(--wp-sys-text-primary);
    border-color: var(--wp-sys-text-primary);
  }

  .button[data-variant="dark"] {
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
  }

  .face {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-primary);
    padding-inline: var(--wp-space-400);
  }
</style>
