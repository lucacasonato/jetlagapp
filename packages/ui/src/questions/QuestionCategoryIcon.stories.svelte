<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import { QUESTION_CATEGORIES } from "./questions.ts";

  const { Story } = defineMeta({
    title: "Questions/QuestionCategoryIcon",
    component: QuestionCategoryIcon,
    parameters: { status: "beta" },
  });
</script>

<!-- Each category in the three variants and three sizes. The disabled icon is dashed and struck through. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300">
      {#each ["disc", "plain"] as const as variant (variant)}
        {#each ["sm", "md", "lg"] as const as size (size)}
          <Inline gap="300" align="center">
            {#each QUESTION_CATEGORIES as category (category)}
              <QuestionCategoryIcon {category} {variant} {size} />
            {/each}
          </Inline>
        {/each}
      {/each}
      <Inline gap="300" align="center">
        {#each QUESTION_CATEGORIES as category (category)}
          <QuestionCategoryIcon {category} disabled />
        {/each}
      </Inline>
      <Stack gap="100">
        {#each QUESTION_CATEGORIES as category (category)}
          <QuestionCategoryIcon {category} variant="band" />
        {/each}
      </Stack>
    </Stack>
  {/snippet}
</Story>
