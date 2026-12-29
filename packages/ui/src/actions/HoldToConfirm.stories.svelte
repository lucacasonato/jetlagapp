<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Counted from "../harness/Counted.svelte";
  import Grid from "../foundations/Grid.svelte";
  import { BUTTON_VARIANTS } from "./button.ts";
  import HoldToConfirm from "./HoldToConfirm.svelte";

  const { Story } = defineMeta({
    title: "Primitives/HoldToConfirm",
    component: HoldToConfirm,
    parameters: { status: "beta" },
    args: { variant: "destructive", durationMs: 600, mode: "hold" },
    argTypes: {
      variant: { control: "select", options: BUTTON_VARIANTS },
      durationMs: { control: { type: "number", min: 100, max: 2000, step: 100 } },
      mode: { control: "radio", options: ["hold", "twoStep"] },
    },
  });
</script>

<!-- Hold until the button fills (web), or swipe the thumb to the end (iOS, Android). There is no button to tap instead: the keyboard holds Space or Enter, and a screen reader's activation confirms after reading the consequence. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { onConfirm: _onConfirm, onCancel: _onCancel, label: _label, ...props } = args}
    <Counted>
      {#snippet children(press)}
        <HoldToConfirm {...props} label={controlMessages.action.endGame} onConfirm={press} />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<!-- A short hold, for the interaction tests. -->
<Story name="Short hold">
  {#snippet template()}
    <Counted>
      {#snippet children(press)}
        <HoldToConfirm
          variant="destructive"
          durationMs={150}
          label={controlMessages.action.endGame}
          onConfirm={press}
        />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<!-- The long German label at phone width: it wraps, nothing is cut off. -->
<Story name="Long label at phone width">
  {#snippet template()}
    <div class="phone">
      <Grid columns={1} gap="400">
        <HoldToConfirm fullWidth variant="destructive" label={fixtureMessages.action.long} onConfirm={() => {}} />
        <HoldToConfirm fullWidth gesture="slide" variant="destructive" label={fixtureMessages.action.long} onConfirm={() => {}} />
      </Grid>
    </div>
  {/snippet}
</Story>

<!-- Slide to confirm, as on iOS and Android, whatever the look. -->
<Story name="Swipe">
  {#snippet template()}
    <Counted>
      {#snippet children(press)}
        <HoldToConfirm gesture="slide" variant="destructive" label={controlMessages.action.endGame} onConfirm={press} />
      {/snippet}
    </Counted>
  {/snippet}
</Story>

<!-- One column: on a phone the slider is a full-width control, never squeezed into half a row. -->
<Story name="Matrix">
  {#snippet template()}
    <div class="phone">
    <Grid columns={1} gap="500">
      <HoldToConfirm label={controlMessages.action.endGame} onConfirm={() => {}} />
      <HoldToConfirm variant="destructive" size="lg" label={controlMessages.action.endGame} onConfirm={() => {}} />
      <HoldToConfirm mode="twoStep" label={controlMessages.action.endGame} onConfirm={() => {}} />
      <HoldToConfirm disabled label={controlMessages.action.endGame} onConfirm={() => {}} />
      <HoldToConfirm
        disabled
        disabledReason={fixtureMessages.reason.pending}
        label={controlMessages.action.endGame}
        onConfirm={() => {}}
      />
      <HoldToConfirm fullWidth label={fixtureMessages.action.long} onConfirm={() => {}} />
    </Grid>
    </div>
  {/snippet}
</Story>

<style>
  .phone {
    max-inline-size: 20rem;
  }
</style>
