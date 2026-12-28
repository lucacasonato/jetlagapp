<!--
  The Apple and Google sign-in buttons (04 §5.4; V2-7). Each provider's
  guidelines win over the brand look. Checked 2026-12-28 against the pages
  named below; `marks/README.md` lists the asset files and their terms.

  Apple, Human Interface Guidelines "Sign in with Apple"
  (developer.apple.com/design/human-interface-guidelines/sign-in-with-apple):
  - Titles: only "Sign in with Apple", "Sign up with Apple" or "Continue with
    Apple", first word and "Apple" capitalised. `wording` picks the first or
    the last.
  - Styles: black (light backgrounds; never on dark ones), white (dark
    backgrounds), white with a black outline (white or light backgrounds). Logo
    and title are both white or both black. Fill stays black or white.
  - Shape and size: rectangle, any corner radius that matches the app's other
    buttons (square to capsule). At least 140 wide and 30 high, a margin of a
    tenth of the height around it, and no smaller than the other sign-in
    buttons on the screen.
  - Logo: Apple's file from Apple Design Resources, never redrawn or cropped,
    no vertical padding added, its height equal to the button's. The file holds
    the space between the logo, the edge and the title.
  - Title: the system font preferred, its size 43% of the button height,
    centred vertically. At least 8% of the width stays free after it.

  Google, "Sign in with Google" branding guidelines
  (developers.google.com/identity/branding-guidelines):
  - Titles: "Sign in with Google", "Sign up with Google" or "Continue with
    Google"; may be translated; never "Google" alone.
  - Themes: light (#FFFFFF, #747775 1px inside stroke, #1F1F1F text), dark
    (#131314, #8E918F, #E3E3E3), neutral (#F2F2F2, no stroke, #1F1F1F). The
    colours are tokens (`--wp-sys-sign-in-*`).
  - Font: Google Sans Medium 14/20 (the page allows no other font).
  - Padding: Android and web 12 before the "G", 10 after it, 12 after the
    text; iOS 16, 12, 16. In the kit's files the button is 40 high, the "G" 20
    by 20, the rectangle's corners 4.
  - Shape: rectangle or pill. Scaling is allowed when the aspect ratio is kept,
    so every number above is multiplied by height / 40.
  - Logo: the standard multicolour "G" from the kit (`marks/google-g.svg`),
    unchanged. Never recoloured, stretched or redrawn.
  - Prominence: at least as prominent as other providers.

  So both buttons share one height (the app's large button,
  `--wp-size-target-primary`), one width (their container, at least 140), one
  shape (`socialShape`: pill on iOS and Android, Google's rectangle on the
  web) and, by default, one fill (`defaultSocialVariant`). `variant` picks a
  provider's style; a style of the other provider is ignored. The marks are
  decoration: the button is named by its title. States: default, `loading`
  (busy, presses ignored, the spinner takes the logo's place) and `error` (the
  message under the button).

  Apple's logo is the kit's left-aligned "Large" file (`marks/apple-logo-*.svg`,
  see `marks/README.md`), loaded as an image so it stays byte for byte.
-->
<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import Spinner from "../display/Spinner.svelte";
  import { useLook } from "../context/look.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import GoogleMark from "./GoogleMark.svelte";
  import appleLogoBlack from "./marks/apple-logo-black.svg?url";
  import appleLogoWhite from "./marks/apple-logo-white.svg?url";
  import {
    appleLogoColour,
    type AppleVariant,
    defaultSocialVariant,
    isVariantOf,
    type SocialProvider,
    socialSchemeIsDark,
    socialShape,
    socialTitleKey,
    type SocialVariant,
    type SocialWording,
  } from "./social.ts";

  interface Props {
    provider: SocialProvider;
    /** The provider's own style. Without it, the style follows the background. */
    variant?: SocialVariant | undefined;
    wording?: SocialWording;
    loading?: boolean;
    error?: boolean;
    onPress: () => void;
  }

  const {
    provider,
    variant,
    wording = "continue",
    loading = false,
    error = false,
    onPress,
  }: Props = $props();

  // Apple's logo artwork, by the logo's colour.
  const appleLogos = { white: appleLogoWhite, black: appleLogoBlack } as const;

  const look = useLook();
  const messages = getMessagesContext();
  const theme = getOptionalThemeContext();
  const systemDark = new MediaQuery("prefers-color-scheme: dark", false);

  const label = $derived({ key: socialTitleKey(provider, wording) });
  const title = $derived(messages.resolve(label));
  const dark = $derived(socialSchemeIsDark(theme?.theme ?? "system", systemDark.current));
  const style = $derived<SocialVariant>(
    variant !== undefined && isVariantOf(provider, variant) ? variant : defaultSocialVariant(provider, dark),
  );
  const appleLogoUrl = $derived(
    provider === "apple" ? appleLogos[appleLogoColour(style as AppleVariant)] : undefined,
  );
</script>

<span class="social">
  <span
    class="button"
    data-variant={style}
    data-provider={provider}
    data-look={look.value}
    data-shape={socialShape(look.value)}
  >
    <Pressable {onPress} {label} busy={loading} radius="inherit" hitSlop="outset">
      <span class="face">
        {#if loading}
          <span class="mark spinner"><Spinner size="sm" tone="inherit" decorative /></span>
        {:else if provider === "google"}
          <span class="mark"><GoogleMark /></span>
        {:else}
          <span class="mark"><img src={appleLogoUrl} alt="" /></span>
        {/if}
        <span class="title">{title}</span>
      </span>
    </Pressable>
  </span>
  {#if error}
    <span role="alert"><Text msg={{ key: "onboarding.social.error" }} role="caption" tone="danger" /></span>
  {/if}
</span>

<style>
  .social {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    inline-size: 100%;
    /* Neither guideline lets the title be cut, so the button is never
       narrower than its content (nor than Apple's 140). */
    min-inline-size: max-content;
  }

  .button {
    /* One height for both providers: the app's large button. `--u` is one
       pixel of Google's 40 high drawings at this height. */
    --social-h: var(--wp-size-target-primary);
    --u: calc(var(--social-h) / 40);
    --pad-start: calc(var(--u) * 12);
    --gap: calc(var(--u) * 10);
    --pad-end: calc(var(--u) * 12);
    --fill: transparent;
    --ink: currentColor;
    --stroke: transparent;
    --wp-pressable-fg: var(--ink);
    --wp-state-layer-color: var(--ink);
    position: relative;
    display: flex;
    box-sizing: border-box;
    inline-size: 100%;
    min-inline-size: 140px;
    block-size: var(--social-h);
    /* Google's rectangle: 4 at 40 high. */
    border-radius: calc(var(--u) * 4);
    background: var(--fill);
    color: var(--ink);
  }

  /* The stroke is 1 px inside the box (as Google draws it) and over the
     content, so Apple's logo file keeps the button's full height. */
  .button::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1px var(--stroke);
    pointer-events: none;
  }

  .button[data-shape="pill"] {
    border-radius: calc(var(--social-h) / 2);
  }

  .button > :global(.pressable) {
    flex: 1;
    justify-content: center;
    min-inline-size: 0;
  }

  .button[data-provider="google"][data-look="ios"] {
    --pad-start: calc(var(--u) * 16);
    --gap: calc(var(--u) * 12);
    --pad-end: calc(var(--u) * 16);
  }

  .button[data-variant="black"] {
    --fill: var(--wp-sys-sign-in-apple-black-fill);
    --ink: var(--wp-sys-sign-in-apple-black-text);
  }

  .button[data-variant="white"] {
    --fill: var(--wp-sys-sign-in-apple-white-fill);
    --ink: var(--wp-sys-sign-in-apple-white-text);
  }

  .button[data-variant="outline"] {
    --fill: var(--wp-sys-sign-in-apple-outline-fill);
    --ink: var(--wp-sys-sign-in-apple-outline-text);
    --stroke: var(--wp-sys-sign-in-apple-outline-stroke);
  }

  .button[data-variant="light"] {
    --fill: var(--wp-sys-sign-in-google-light-fill);
    --ink: var(--wp-sys-sign-in-google-light-text);
    --stroke: var(--wp-sys-sign-in-google-light-stroke);
  }

  .button[data-variant="dark"] {
    --fill: var(--wp-sys-sign-in-google-dark-fill);
    --ink: var(--wp-sys-sign-in-google-dark-text);
    --stroke: var(--wp-sys-sign-in-google-dark-stroke);
  }

  .button[data-variant="neutral"] {
    --fill: var(--wp-sys-sign-in-google-neutral-fill);
    --ink: var(--wp-sys-sign-in-google-neutral-text);
  }

  .face {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: 0;
    max-inline-size: 100%;
    block-size: 100%;
    padding-inline: var(--pad-start) var(--pad-end);
    gap: var(--gap);
  }

  .title {
    white-space: nowrap;
  }

  .mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
  }

  /* Google: the "G" is 20 by 20 at 40 high, the title 14 on a 20 line. */
  .button[data-provider="google"] .mark {
    inline-size: calc(var(--u) * 20);
    block-size: calc(var(--u) * 20);
  }

  .button[data-provider="google"] .title {
    font-family: "Google Sans", sans-serif;
    font-weight: 500;
    font-size: calc(var(--u) * 14);
    line-height: calc(var(--u) * 20);
    letter-spacing: 0;
  }

  /* Apple: the logo file is as high as the button and holds its own spacing
     to the edge and the title; the title is 43% of the height in the system
     font; at least 8% of the width stays free after it. */
  .button[data-provider="apple"] .face {
    gap: 0;
    padding-inline: 0 max(8%, calc(var(--u) * 12));
  }

  .button[data-provider="apple"] .mark {
    block-size: var(--social-h);
  }

  .button[data-provider="apple"] .mark > img {
    block-size: 100%;
    inline-size: auto;
  }

  .button[data-provider="apple"] .title {
    font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
    font-weight: 500;
    font-size: calc(var(--social-h) * 0.43);
    line-height: 1;
    letter-spacing: 0;
  }

  .button[data-provider="apple"] .spinner {
    margin-inline: calc(var(--u) * 12);
  }

  .spinner {
    inline-size: calc(var(--u) * 20);
    block-size: calc(var(--u) * 20);
  }

</style>
