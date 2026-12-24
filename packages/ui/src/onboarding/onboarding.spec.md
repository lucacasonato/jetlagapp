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
`onResend`, `onChangeAddress`, `onOpenMail`. A `CodeInput` (autofill, paste), a
resend button that is off until `resendAvailableAt` on server time with a
TimerChip, the magic-link hint, "Open mail app" (native only), change address.
Errors go through the field's live region, success is announced. Needs a
`ClockProvider`.

## PasskeyPrompt

`mode` (`create`, `signIn`, `upgrade`), `platform`, `state` (`idle`, `waiting`,
`success`, `cancelled`, `unsupported`, `error`), `onContinue`, `onUseEmail`,
`onSkip`. "Use email code instead" is always there; cancelled is a neutral note;
unsupported leaves only the email route.

## SocialSignInButton

`provider` (`apple`, `google`), `variant` (provider styles), `loading`, `error`,
`onPress`. Labels from the catalog. Provider rules override the brand look.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- SocialSignInButton: the provider logos (their kits and rules) are not drawn.
  Each provider's exact size, colour and spacing rules need a person to check.
- PermissionPrimer: illustrations per platform; the copy needs a person's review
  against the real system prompts on iOS and Android; the browser help per
  browser.
- EmailOtpVerification: autofill checked on a device; the magic-link route is
  the screen's (SCR-01).
- PasskeyPrompt: real platform sheets (SCR-01, AUTH-02).
