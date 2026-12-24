<!--
  An answer in one line, for the history (04 §5.6): the category glyph, the
  question's subject and the answer. An asserted answer and an answer in a
  Trickster window carry a small marker, so a long list stays honest. A
  Trickster window marker is the same on every answer in the window.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { answerMsg, answerText, CATEGORY_NAME_KEYS, sentenceRef } from "./keys.ts";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import type { AnswerView, PublicProvenanceView, QuestionRef } from "./questions.ts";

  interface Props {
    question: QuestionRef;
    answer: AnswerView;
    provenance?: PublicProvenanceView | undefined;
    tricksterWindow?: boolean;
  }

  const { question, answer, provenance, tricksterWindow = false }: Props = $props();

  const messages = getMessagesContext();
  const sentence = $derived(sentenceRef((ref) => messages.resolve(ref), question));
  const label = $derived({
    key: "ask.summaryLine.label",
    params: {
      category: messages.resolve({ key: CATEGORY_NAME_KEYS[question.category] }),
      sentence: messages.resolve(sentence),
      answer: answerText((ref) => messages.resolve(ref), answer),
      flags: [
        provenance?.kind === "asserted" ? messages.resolve({ key: "ask.summaryLine.asserted" }) : undefined,
        tricksterWindow ? messages.resolve({ key: "ask.summaryLine.trickster" }) : undefined,
      ].filter((flag) => flag !== undefined).join(", "),
    },
  });
</script>

<span class="line" role="group" aria-label={messages.resolve(label)}>
  <span class="visual" aria-hidden="true">
    <QuestionCategoryIcon category={question.category} size="sm" />
    <span class="sentence"><Text msg={sentence} role="callout" maxLines={2} /></span>
    <Text msg={answerMsg(answer)} role="bodyStrong" />
    {#if provenance?.kind === "asserted"}
      <Icon name="ui.info" size="sm" />
    {/if}
    {#if tricksterWindow}
      <Icon name="card.curse" size="sm" />
    {/if}
  </span>
</span>

<style>
  .visual {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .sentence {
    flex: 1;
    min-inline-size: 0;
  }
</style>
