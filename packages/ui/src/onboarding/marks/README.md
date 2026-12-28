# Sign-in marks

The providers' own artwork for `SocialSignInButton`. Do not redraw, recolour,
stretch or crop it.

The titles next to the marks use the app's button type, not the fonts the
guidelines name (Google Sans Medium; Apple's system font at 43% of the button
height). That is the product owner's decision (2026-12-28), so the app ships no
Google Sans font (`@fontsource/google-sans` was removed).

## `google-g.svg`

- Source:
  https://developers.google.com/static/identity/images/signin-assets.zip, linked
  from https://developers.google.com/identity/branding-guidelines. Fetched
  2026-12-28 (zip SHA-256
  `ba884069e12093b06bcfd776915081254a7c95094b80d50be2c5dc6bac1c1da1`).
- Taken from
  `Android + Web/SVG/Light/Theme=Light, Show text=No, Shape=Square, Platform=Android+Web.svg`.
  The "G" is the same in the Light, Dark and Neutral files, so one copy serves
  all three themes.
- Changed: the two paths that draw the button (fill and stroke) are removed,
  because the component draws the button in each theme's colours, and the
  `viewBox` is `10 10 20 20`, the "G"'s own 20 by 20 box in that file. The "G"
  markup is unchanged. `GoogleMark.svelte` inlines it (Safari does not draw its
  `foreignObject` gradient inside an `<img>`) and makes its ids unique per
  instance.
- Terms: the branding guidelines above, and Google's rules for third-party use
  of its brand features: https://about.google/brand-resource-center/.

## `apple-logo-white.svg`, `apple-logo-black.svg`

- Source: "Sign in with Apple Logo" on
  https://developer.apple.com/design/resources/
  (https://devimages-cdn.apple.com/design/resources/download/Logo-Sign-in-with-Apple.dmg),
  linked from
  https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple.
  Added 2026-12-28.
- Files, byte for byte: `Logo - SIWA - Left-aligned - White - Large.svg` and
  `Logo - SIWA - Left-aligned - Black - Large.svg` (the logo for a button with a
  logo and text; the kit's 44 high drawing). Large is the size whose logo is
  closest to Google's "G" next to it, as the HIG asks for matching logo sizes.
  The white one is for the black style, the black one for the white and outline
  styles. The files hold their own padding; the button draws them at its full
  height and never crops them.
- Licence: the "Apple Inc. Developer Artwork License Agreement for Sign in with
  Apple" (EA1677, 2020-01-30), accepted by the product owner. It allows the
  artwork only for Apple Developer Program members, only in the interface of an
  app for Apple platforms (and its web version with the same name and features),
  only to show that the app supports Sign in with Apple. It forbids using it on
  its own, modifying it, or redistributing it for any other use. The licence
  text is not in the repository.
