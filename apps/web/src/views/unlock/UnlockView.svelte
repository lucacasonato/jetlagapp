<!--
  The guided unlock (03 §3.3, A12 and A13a; view): the edition, the question
  and its outcome. It draws `model` and reports every action through
  `actions` (V2-17). It knows no server: the controller decides what each
  answer meant.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    EmptyState,
    ErrorState,
    Heading,
    Icon,
    List,
    ListItem,
    Spinner,
    Tag,
    Text,
    UnlockChallenge,
  } from "@jetlag/ui";
  import BenefitList from "./BenefitList.svelte";
  import type { UnlockActions, UnlockModel } from "./types.ts";
  import UnlockFrame from "./UnlockFrame.svelte";

  interface Props {
    model: UnlockModel;
    actions: UnlockActions;
    wide: boolean;
  }

  const { model, actions, wide }: Props = $props();

  // The typed word lives here, above the layout switch, so crossing the wide
  // breakpoint (which draws the page again) does not lose it.
  let answer = $state("");

  const benefits = $derived(
    model.product === "base"
      ? [
        { key: "unlock.benefits.base.maps" },
        { key: "unlock.benefits.base.rooms" },
        { key: "unlock.benefits.base.start" },
        { key: "unlock.benefits.base.reference" },
      ]
      : [
        { key: "unlock.benefits.exp1.rooms" },
        { key: "unlock.benefits.exp1.reference" },
      ],
  );
</script>

{#snippet why()}
  <div class="why">
    <Heading msg={{ key: "unlock.why.title" }} level={2} />
    <Text msg={{ key: "unlock.why.body" }} role="body" tone="secondary" as="p" />
  </div>
  <BenefitList title={{ key: "unlock.benefits.preview" }} items={benefits} />
{/snippet}

{#snippet successFoot()}
  {#if model.offerExpansion}
    <Button
      label={{ key: "unlock.success.continue" }}
      variant="primary"
      size="lg"
      fullWidth
      onPress={actions.onContinue}
    />
    <Text msg={{ key: "unlock.expansion.question" }} role="callout" tone="secondary" as="p" />
    <Button
      label={{ key: "unlock.success.expansion.yes" }}
      variant="secondary"
      size="lg"
      fullWidth
      onPress={actions.onExpansion}
    />
  {:else}
    <Button
      label={{ key: "unlock.success.continue" }}
      variant="primary"
      size="lg"
      fullWidth
      onPress={actions.onContinue}
    />
  {/if}
{/snippet}

{#if model.step === "loading"}
  <UnlockFrame {wide}>
    <div class="center" data-testid="unlock-loading"><Spinner size="lg" /></div>
  </UnlockFrame>
{:else if model.step === "failed"}
  <UnlockFrame {wide}>
    <div data-testid="unlock-failed">
      <ErrorState
        title={{ key: "unlock.flow.failed.title" }}
        body={model.failure}
        onRetry={actions.onRetry}
      />
    </div>
  </UnlockFrame>
{:else if model.step === "none"}
  <UnlockFrame {wide}>
    <div data-testid="unlock-none">
      <EmptyState
        title={{ key: "unlock.noEdition.title" }}
        body={{ key: "unlock.noEdition.body" }}
      />
    </div>
  </UnlockFrame>
{:else if model.step === "already"}
  <UnlockFrame {wide}>
    <div data-testid="unlock-already">
      <EmptyState
        icon="ui.success"
        title={{ key: "unlock.already.title" }}
        body={{ key: "unlock.already.body" }}
        action={{ label: { key: "unlock.success.continue" }, onPress: actions.onContinue }}
      />
    </div>
  </UnlockFrame>
{:else if model.step === "pick"}
  <UnlockFrame {wide}>
    <div class="pick" data-testid="unlock-pick">
      <Heading msg={{ key: "unlock.edition.title" }} level={2} />
      <Text msg={{ key: "unlock.edition.body" }} role="body" tone="secondary" as="p" />
      <List label={{ key: "unlock.edition.title" }}>
        {#each model.editions as edition (edition.id)}
          <ListItem
            title={edition.name}
            subtitle={edition.detail}
            onPress={() => actions.onPickEdition(edition.id)}
          >
            {#snippet trailing()}
              {#if edition.unlocked}
                <Tag label={{ key: "unlock.edition.unlocked" }} />
              {/if}
            {/snippet}
          </ListItem>
        {/each}
      </List>
    </div>
  </UnlockFrame>
{:else if model.step === "success"}
  <UnlockFrame {wide} foot={successFoot}>
    <div class="success" data-testid="unlock-success">
      <span class="mark"><Icon name="ui.success" size="lg" /></span>
      <Heading msg={{ key: "unlock.success.title" }} level={2} />
      <BenefitList title={{ key: "unlock.benefits.title" }} items={benefits} />
    </div>
  </UnlockFrame>
{:else}
  <UnlockFrame {wide} aside={why} flush>
    <div class="challenge" data-testid="unlock-challenge" data-phase={model.phase}>
      {#if model.failure !== undefined}
        <div data-testid="unlock-notice">
          <Banner tone="warning" title={model.failure} />
        </div>
      {/if}
      <UnlockChallenge
        product={model.product}
        challenge={model.challenge}
        state={model.phase}
        blockedUntil={model.blockedUntil}
        skipsRemaining={model.skipsRemaining}
        swapping={model.swapping}
        pinned={!wide}
        column="narrow"
        bind:answer
        onSubmit={actions.onSubmit}
        onNewQuestion={actions.onNewQuestion}
        onLeave={actions.onLeave}
      />
    </div>
  </UnlockFrame>
{/if}

<style>
  .center {
    display: flex;
    justify-content: center;
    padding-block: var(--wp-space-800);
  }

  .why,
  .pick,
  .success {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .success {
    align-items: flex-start;
    gap: var(--wp-space-300);
  }

  /* The success tone, in the same hexagon as the other marks. */
  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: calc(var(--wp-size-icon-lg) * 1.75);
    block-size: calc(var(--wp-size-icon-lg) * 1.75);
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
    clip-path: polygon(25% 6.7%, 75% 6.7%, 100% 50%, 75% 93.3%, 25% 93.3%, 0 50%);
  }

  .challenge {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-300);
    min-block-size: 0;
  }
</style>
