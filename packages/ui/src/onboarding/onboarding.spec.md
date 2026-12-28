# Onboarding: PermissionPrimer, EmailOtpVerification, PasskeyPrompt, SocialSignInButton

04 §5.2 (PermissionPrimer), §5.4, §5.9.16. Status: `beta`. Message keys:
`primer.*`, `onboarding.*` (all `draft`).

## PermissionPrimer

`kind` (`locationWhileUsing`, `locationRun`, `notifications`, `camera`,
`motion`, `pwaInstall`), `platform` (`ios`, `android`, `web`), `state`
(`notAsked`, `denied`, `limited`, `granted`), `onContinue`, `onOpenSettings`,
`onSkip`. `primerCopy` picks the messages (unit tested against the catalog).

- The location primer says: one While Using prompt (never Always), keep Precise
  on, sharing continues with the screen off only during runs. `locationRun` is
  the explainer with no prompt: the blue indicator and Live Activity (iOS) or
  the "Sharing location" notification (Android), stops at pauses, rest and the
  end, and closing from the app switcher stops it. The web variant names the
  browser indicator and that closing the tab stops sharing.
- `denied` and `limited` cannot be fixed by asking: they explain and offer "Open
  settings" (web: how to re-enable in the browser). `granted` says so.
- Never blocks: "Not now" is always there, with what stays off.

## EmailOtpVerification

`email`, `length`, `resendAvailableAt`, `state` (`awaiting`, `verifying`,
`wrong`, `expired`, `rateLimited`, `verified`), `attemptsLeft`, `onSubmit`,
`onResend`, `onChangeAddress`, `onOpenMail`, `resendNotice`, `fill`,
`titleHidden`. A `CodeInput` (autofill, paste), the magic-link hint, then the
actions at full width: a resend button that is off until `resendAvailableAt` on
server time and counts down in its label, "Open mail app" (native only), change
address. Full-width actions keep every label clear of the content edge. The
address is bold and wraps only after the @. `resendNotice` shows next to the
resend button in the warning tone (a rate limit; the button counts down). `fill`
puts the actions at the bottom of the height given. Errors go through live
regions, success is announced. Needs a `ClockProvider`.

## PasskeyPrompt

`mode` (`create`, `signIn`, `upgrade`), `state` (`idle`, `waiting`, `success`,
`cancelled`, `unsupported`, `error`), `onContinue`, `onUseEmail`, `onSkip`,
`fill`. `create` and `signIn` always offer "Use email code instead"; unsupported
leaves only the email route. `upgrade` is for someone already signed in: "Add a
passkey" and "Not now", never the email code (it reads as a new sign-in), and
unsupported leaves only "Continue". Cancelled is a neutral note. `fill` puts the
actions at the bottom of the height given.

## SocialSignInButton

`provider` (`apple`, `google`), `variant` (the provider's own styles: Apple
`black`, `white`, `outline`; Google `light`, `dark`, `neutral`), `wording`
(`continue`, the default, to match "Continue with email", or `signIn`),
`loading`, `error`, `onPress`. The providers' guidelines override the brand
look; the component's header lists each rule and the page it comes from.

- Both buttons have one height (`--wp-size-target-primary`, the app's large
  button), the container's width (at least 140, never narrower than the title),
  one shape (pill on iOS and Android, Google's 4-at-40 rectangle on the web)
  and, without `variant`, one fill: Apple black and Google dark on light themes,
  Apple white and Google light on dark ones. Apple black is never used on a dark
  page.
- Google: the kit's colours as tokens (`--wp-sys-sign-in-*`), the "G" 20 by 20
  and padding 12/10/12 (iOS 16/12/16), all scaled by height / 40.
- Apple: the logo file at the button's full height, at least 8% of the width
  free after the title.
- Titles: the app's button type (`Text role="button"`), the same font, size and
  weight as the passkey and email buttons. This is the product owner's decision
  and overrides both guidelines' type rules (Google Sans Medium 14/20; Apple's
  title at 43% of the height).
- The marks are decoration; the button is named by its title. `loading` puts the
  spinner in the logo's place. `SocialSignInList` lists the buttons for the
  current look: Google first on Android, Apple first on iOS and web.

The assets, their sources and their terms are in `marks/README.md`: Google's "G"
from its kit, and Apple's left-aligned "Large" logos (white and black, byte for
byte, under Apple's artwork licence, which the product owner accepted). The
component never draws a logo itself. The native shells use the platform sign-in
buttons (NAT), so these are for the web.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- SocialSignInButton: the Apple button is checked against Apple's own button at
  the same size.
- PermissionPrimer: illustrations per platform; the copy needs a person's review
  against the real system prompts on iOS and Android; the browser help per
  browser.
- EmailOtpVerification: autofill checked on a device; the magic-link route is
  the screen's (SCR-01).
- PasskeyPrompt: real platform sheets (SCR-01, AUTH-02).
