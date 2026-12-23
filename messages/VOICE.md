# Voice guide and reviewer checklist

This guide is for anyone who writes or approves text in `messages/` and
`content/`. A message cannot ship until a human has read it against the
checklist at the end. Drafts may come from anywhere, including AI-assisted ones.
Every draft is rewritten by the reviewer until it reads like a person wrote it.

## Voice

The app sounds like the rulebook: short, dry, and sometimes a little cheeky
where a joke costs nothing. It does not cheer and it does not apologise. It does
not explain what the screen already shows.

Be plain and exact when the text is about a deadline, an error or a rule. Say
what happened, what it means for the player, and what they can do. Use the
numbers and names the player will see on screen.

One message says one thing. If the title says it, the body does not say it
again.

## What reviewers reject

- Filler and hype words: seamless, effortless, "unlock the power of", "dive in",
  "get ready to", "Oops!", "awesome", "amazing", "supercharge", "elevate",
  "delve", "journey", "simply". ("Unlock" is fine where it means the game's
  unlock challenge.)
- Exclamation marks as a default. Use one only where the rulebook would shout.
- Chirpy tone, and emoji used as decoration.
- "Not X, but Y" framing, "more than just a …", and similar contrast set-ups.
- Lists of three adjectives or phrases written for rhythm.
- Em-dash asides. Use a full stop or a comma.
- Explaining the feature instead of telling the player what to do.
- Apologies for things that are not our fault, and "please" on every line.
- Restating the title in the body.

## Wording rules

- Use the glossary terms: "hiding zone", not "zone circle". Pick one name for a
  thing and keep it across the app.
- Write whole sentences with placeholders. Do not build a sentence from several
  messages.
- Plurals go through `.match`. Check that each variant reads correctly.
- Distances, times and durations go through `:jl:distance`, `:jl:datetime` and
  `:jl:duration`. Never write a number with a unit in the text. Lint rejects it.
- Text that can reach a seeker, a lock screen or a notification preview must not
  contain anything only the hider should know.
- Buttons are verbs in the imperative: "Send answer", "Start game". Labels and
  titles do not end with a full stop. Sentences do.
- Write for people who are walking, on a train or in the sun. Short words, short
  lines.

## Examples

### Errors

| Don't                                                                     | Do                                                                                      |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Oops! Something went wrong while sending your answer. Please try again!   | Answer not sent. It will go out when you have a connection.                             |
| Hold on! You can't cast this curse right now because a curse is in place. | A blocking curse is active. You can cast again when it ends.                            |
| Seekers are too close for this curse to work, which is a bit of a shame.  | `Seekers are {$distance :jl:distance} away. This curse needs {$required :jl:distance}.` |

### Deadlines

| Don't                                         | Do                                                      |
| --------------------------------------------- | ------------------------------------------------------- |
| Hurry! Your time is almost up, so answer now! | `{$remaining :jl:duration style=narrow} left to answer` |
| Your answer deadline is coming up soon.       | Answer due in `{$remaining :jl:duration}`.              |

The first Do shows the message as written in the catalog. The player sees, for
example, "12m left to answer".

### Buttons and empty states

| Don't                                                    | Do                     |
| -------------------------------------------------------- | ---------------------- |
| Let's go!                                                | Start game             |
| No games yet! Ready to dive in and start your adventure? | No games yet.          |
| Nobody here. Invite your friends to get the fun started! | Nobody has joined yet. |

### Notifications

| Don't                                                | Do                                       |
| ---------------------------------------------------- | ---------------------------------------- |
| Heads up! A new question just landed. Time to shine! | The seekers asked a question.            |
| Your location sharing was seamlessly paused.         | Location sharing stopped. Tap to resume. |

### Where a little humour fits

Humour is allowed when nothing depends on the text. Never in an error, a
deadline or a rule.

| Don't                                                         | Do                                  |
| ------------------------------------------------------------- | ----------------------------------- |
| You have no cards! Time to draw some and get the party going! | No cards. Draw one when you can.    |
| No curses are active. Everything is going wonderfully!        | No curses. Enjoy it while it lasts. |

## Reviewer checklist

Check each message before approving it. Approve only when every line holds.

1. Read it aloud. It sounds like something a person would say or write.
2. It contains none of the rejected words, tones or constructions above.
3. It says one thing and does not repeat its title or the screen around it.
4. Deadlines, errors and rules are exact: what happened, what it means, what to
   do. Numbers and names match what is on screen.
5. Terms match the glossary and the rest of the app.
6. Every placeholder is a whole-sentence placeholder. Nothing is concatenated.
7. Every `.match` variant reads correctly, including `one` and the `*` variant.
8. No literal number with a unit. Distances and times use the `:jl:*` functions.
9. Nothing in a message that can reach seekers or a lock screen reveals hider
   information.
10. The text fits its place: buttons and tab titles stay within the length
    hints, and the `en-XA` build still fits the layout.
11. There is a context note for the translator where the meaning is not obvious
    ("Button, max ~20 chars, imperative").
12. The key follows `<area>.<screen>.<element>` and is not reused for a
    different meaning. If the meaning changed, the key changed.

## Approving

List what needs review, then approve the keys you checked:

```sh
deno task i18n review list --drafts
deno task i18n review approve game.answerSheet.sendButton --reviewer="Name"
```

This writes the key's hash, your name and the time to
`messages/en/_review.json`. Any later edit to the message text, apart from
whitespace, makes it a draft again. Release builds fail while a reachable
message is a draft:

```sh
deno task i18n:release
```
