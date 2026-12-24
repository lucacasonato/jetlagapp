<!--
  Story harness for StackScreen: a small router. The stack lives here, a push
  button adds a screen and `onBack` removes it. Buttons above the stage send
  the predictive back events the Android shell would send, for the tests and
  for trying the preview by hand.
-->
<script lang="ts">
  import {
    fixtureMessages,
    navDepth,
    navMessages,
    navRow,
  } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { backCancel, backCommit, backProgress } from "./back.ts";
  import StackHost from "./StackHost.svelte";
  import StackScreen from "./StackScreen.svelte";

  interface Props {
    /** `confirm`: screens above the first ask before they let go. */
    kind?: "plain" | "confirm";
    /** Shows the buttons that send predictive back events. */
    predictive?: boolean;
    rows?: number;
  }

  const { kind = "plain", predictive = false, rows = 40 }: Props = $props();

  let stack = $state([1]);

  function push(): void {
    stack = [...stack, stack.length + 1];
  }

  function pop(): void {
    stack = stack.slice(0, -1);
  }
</script>

{#if predictive}
  <Inline gap="200" wrap>
    <Button
      variant="secondary"
      label={navMessages.demo.preview}
      onPress={() => backProgress(0.6, "left")}
    />
    <Button variant="secondary" label={navMessages.demo.commit} onPress={() => backCommit()} />
    <Button variant="secondary" label={navMessages.demo.cancel} onPress={() => backCancel()} />
  </Inline>
{/if}

<div class="stage">
  <StackHost>
    {#each stack as depth (depth)}
      <StackScreen
        id={`screen-${depth}`}
        title={depth === 1 ? navMessages.title.questions : navDepth(depth)}
        subtitle={depth === 1 ? undefined : navMessages.subtitle}
        largeTitle={depth === 1}
        animateEnter={depth !== 1}
        backTitle={depth === 2 ? navMessages.title.questions : navDepth(depth - 1)}
        onBack={depth === 1 ? undefined : pop}
        backBehaviour={kind === "confirm" && depth > 1 ? "confirm" : "default"}
        confirm={kind === "confirm" ? navMessages.confirm : undefined}
        trailing={depth === 1
          ? [{ id: "more", icon: "ui.more", label: navMessages.action.more, onPress: () => {} }]
          : []}
      >
        <div class="content">
          <Stack gap="300" align="start">
            <Button variant="primary" label={navMessages.demo.next} onPress={push} />
            <Text msg={fixtureMessages.text.body} as="p" />
            {#each Array.from({ length: rows }, (_, index) => index + 1) as index (index)}
              <Text msg={navRow(index)} as="p" />
            {/each}
          </Stack>
        </div>
      </StackScreen>
    {/each}
  </StackHost>
</div>

<style>
  .stage {
    display: flex;
    flex-direction: column;
    position: relative;
    block-size: 32rem;
    margin-block-start: var(--wp-space-200);
    border: 1px solid var(--wp-sys-border-subtle);
  }

  .content {
    padding: var(--wp-space-400);
  }
</style>
