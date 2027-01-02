<!--
  The details of a cast (03 §2.9.6, step 3): what the curse needs from the
  hider besides its cost. The number or the words the cost records, Distant
  Cuisine's country, the three questions Drained Brain bans, the destination
  of the Mediocre Travel Agent, a route for U-Turn, a home address, and the
  conditions only the hider can vouch for. A view: props in, callbacks out
  (V2-17).
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import {
    Banner,
    Checkbox,
    getMessagesContext,
    PickList,
    Select,
    Stack,
    Stepper,
    Text,
    TextField,
    userText,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { CastFlowState, CastPlanView } from "./curses.ts";
  import { type BanOption, BANS, recordIsNumber } from "./cast.ts";
  import type { StationsView } from "./types.ts";

  interface Props {
    plan: CastPlanView;
    flow: CastFlowState;
    stations: StationsView;
    questions: readonly BanOption[];
    /** The seekers, for the Passenger Princess. */
    seekers: readonly { id: string; name: string }[];
    onSet: (patch: Partial<Omit<CastFlowState, "open" | "offline">>) => void;
    onAssert: (id: string, on: boolean) => void;
  }

  const { plan, flow, stations, questions, seekers, onSet, onAssert }: Props =
    $props();

  const messages = getMessagesContext();
  // The question of the Gilded Inquiry, as a list the hider can search.
  const secretOptions = $derived(
    plan.params.includes("secret")
      ? questions.map((q) => ({
        value: q.id,
        label: messages.resolve(q.text),
        group: {
          id: q.category,
          label: ref(`question.category.${q.category}.name`),
          icon: `category.${q.category}` as IconName,
        },
      }))
      : [],
  );

  const kind = $derived(plan.physical?.record);
  const numeric = $derived(recordIsNumber(plan));
  const asserted = $derived([
    ...plan.conditions.filter((c) => c.level === "asserted"),
    ...plan.conditions.filter((c) => flow.asserting.includes(c.id) && c.level !== "asserted"),
  ]);
  const stationOptions = $derived(
    stations.kind === "ready"
      ? stations.list.map((s) => ({ value: s.id, label: userText(s.name) }))
      : [],
  );

  // Three questions in different categories.
  const picked = $derived(questions.filter((q) => flow.banned.includes(q.id)));
  const categories = $derived(new Set(picked.map((q) => q.category)));
  function blocked(question: BanOption): boolean {
    return !flow.banned.includes(question.id) &&
      (flow.banned.length >= BANS || categories.has(question.category));
  }
  function ban(id: string, on: boolean): void {
    onSet({
      banned: on
        ? [...flow.banned, id]
        : flow.banned.filter((other) => other !== id),
    });
  }
</script>

<div class="params" data-testid="cast-params">
  <Stack gap="400">
    {#if kind !== undefined}
      {#if numeric}
        <Stepper
          label={ref(`game.cast.record.${kind}`)}
          value={typeof flow.record === "number" ? flow.record : 0}
          min={0}
          max={9999}
          onChange={(value) => onSet({ record: value })}
        />
        {#if flow.record === null}
          <Text msg={ref("game.cast.numberNone")} role="callout" tone="secondary" />
        {/if}
      {:else}
        <TextField
          label={ref(`game.cast.record.${kind}`)}
          value={typeof flow.record === "string" ? flow.record : ""}
          maxlength={120}
          onInput={(value) => onSet({ record: value })}
        />
      {/if}
    {/if}

    {#if plan.params.includes("country")}
      <TextField
        label={ref("game.cast.param.country")}
        value={flow.country}
        maxlength={80}
        onInput={(value) => onSet({ country: value })}
      />
    {/if}

    {#if plan.params.includes("destination")}
      {#if stations.kind === "ready"}
        <Select
          label={ref("game.cast.param.destination")}
          options={stationOptions}
          value={flow.destination}
          searchable
          onChange={(value) => onSet({ destination: value })}
        />
      {:else}
        <Text msg={ref("game.cast.param.stations")} role="callout" tone="secondary" />
      {/if}
    {/if}

    {#if plan.params.includes("pattern")}
      <Stepper
        label={ref("game.cast.param.pattern")}
        value={flow.pattern ?? 0}
        min={0}
        max={99}
        onChange={(value) => onSet({ pattern: value })}
      />
    {/if}

    {#if plan.params.includes("secret")}
      <div data-testid="cast-secret">
        <Stack gap="300">
          <Banner tone="info" title={ref("game.cast.param.secretTitle")} body={ref("game.cast.param.secretBody")} />
          <PickList
            label={ref("game.cast.param.secret")}
            options={secretOptions}
            value={flow.secret}
            onChange={(value) => onSet({ secret: value })}
          />
        </Stack>
      </div>
    {/if}

    {#if plan.params.includes("member")}
      <div data-testid="cast-member">
        <Select
          label={ref("game.cast.param.member")}
          options={seekers.map((m) => ({ value: m.id, label: userText(m.name) }))}
          value={flow.member}
          onChange={(value) => onSet({ member: value })}
        />
      </div>
    {/if}

    {#if plan.params.includes("banned")}
      <fieldset class="bans">
        <legend><Text msg={ref("game.cast.param.banned", { count: BANS })} role="headline" as="span" /></legend>
        <ul class="list">
          {#each questions as question (question.id)}
            <li>
              <Checkbox
                label={question.text}
                checked={flow.banned.includes(question.id)}
                disabled={blocked(question)}
                onChange={(checked) => ban(question.id, checked)}
              />
            </li>
          {/each}
        </ul>
        <Text
          msg={ref("game.cast.param.bannedCount", { done: flow.banned.length, total: BANS })}
          role="callout"
          tone="secondary"
          numeric
        />
      </fieldset>
    {/if}

    {#if plan.homeAddress}
      <Banner tone="warning" title={ref("game.cast.param.addressTitle")} body={ref("game.cast.param.addressBody")} />
      <TextField
        label={ref("game.cast.param.address")}
        value={flow.homeAddress}
        maxlength={200}
        onInput={(value) => onSet({ homeAddress: value })}
      />
    {/if}

    {#if asserted.length > 0}
      <fieldset class="asserts">
        <legend><Text msg={ref("game.cast.param.assertTitle")} role="headline" as="span" /></legend>
        {#each asserted as condition (condition.id)}
          <Checkbox
            label={condition.label}
            checked={flow.assertions.includes(condition.id)}
            onChange={(checked) => onAssert(condition.id, checked)}
          />
        {/each}
        {#if flow.asserting.length > 0}
          <Text msg={ref("game.cast.assert.body")} role="callout" tone="secondary" />
        {/if}
      </fieldset>
    {/if}
  </Stack>
</div>

<style>
  .params {
    box-sizing: border-box;
    inline-size: 100%;
  }

  .bans,
  .asserts {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
