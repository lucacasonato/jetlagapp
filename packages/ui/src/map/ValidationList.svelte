<!--
  The validation report of a draft build (04 §5.7 `ValidationList`, 02
  §1.11): errors first, then warnings, then info, each group with its count.
  An entry says what is wrong and what to do (`maps.validation.<code>.title`
  and `.body`), with its severity in words and an icon, never colour alone.

  "Show on map" is there when the entry names stations or features; the
  screen moves the map to them and selects them (`MapEditorLayer` rings them).
  "Fix" is there when the pipeline offers an automatic fix. With
  `acknowledged`, a warning has a checkbox: warnings must be acknowledged
  before publishing, errors block it, info is listed.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Checkbox from "../inputs/Checkbox.svelte";
  import type { TextContent } from "../msg.ts";
  import { sortedEntries, type ValidationEntry, type ValidationSeverity, validationKey } from "./map-editor.ts";

  interface Props {
    entries: readonly ValidationEntry[];
    /** Indexes of the warnings acknowledged. Without it, no checkboxes. */
    acknowledged?: ReadonlySet<number> | undefined;
    /** The entry shown on the map. */
    shown?: number | undefined;
    onShow?: ((index: number) => void) | undefined;
    onFix?: ((index: number) => void) | undefined;
    onAcknowledge?: ((index: number, acknowledged: boolean) => void) | undefined;
    /** What an entry is about ("Museums"), listed under its card's title. */
    subjectOf?: ((entry: ValidationEntry) => TextContent | undefined) | undefined;
  }

  const { entries, acknowledged, shown, subjectOf, onShow, onFix, onAcknowledge }: Props = $props();

  const SEVERITIES: readonly ValidationSeverity[] = ["error", "warning", "info"];
  type Item = { entry: ValidationEntry; index: number };
  /** Entries of one code are one card: one title, the subjects listed, one checkbox. */
  const groups = $derived(
    SEVERITIES.map((severity) => {
      const items = sortedEntries(entries).filter((e) => e.entry.severity === severity);
      const cards: Item[][] = [];
      const byCode = new Map<string, Item[]>();
      for (const item of items) {
        const card = byCode.get(item.entry.code);
        if (card !== undefined) card.push(item);
        else {
          const made = [item];
          byCode.set(item.entry.code, made);
          cards.push(made);
        }
      }
      return { severity, count: items.length, cards };
    }).filter((g) => g.count > 0),
  );
  const subjects = (card: readonly Item[]): TextContent[] =>
    card.flatMap(({ entry }) => {
      const s = subjectOf?.(entry);
      return s === undefined ? [] : [s];
    });
  const icon = (s: ValidationSeverity) => s === "error" ? "ui.error" : s === "warning" ? "ui.warning" : "ui.info";

  function params(entry: ValidationEntry): Record<string, string | number> {
    return Object.fromEntries(
      Object.entries(entry.params).map(([k, v]) => [k, typeof v === "boolean" ? String(v) : v]),
    );
  }
</script>

<div class="validation" data-validation-list>
  {#if entries.length === 0}
    <div class="clean" data-clean>
      <Icon name="ui.success" />
      <Text msg={{ key: "maps.editor.validation.clean" }} role="bodyStrong" tone="inherit" />
    </div>
  {/if}
  {#each groups as group (group.severity)}
    <section class="group" data-severity={group.severity} aria-labelledby={`validation-${group.severity}`}>
      <Text
        msg={{ key: `maps.editor.validation.group.${group.severity}`, params: { count: group.count } }}
        role="label"
        as="h3"
        id={`validation-${group.severity}`}
      />
      <ul class="entries">
        {#each group.cards as card (card[0]!.index)}
          {const entry = $derived(card[0]!.entry)}
          {const index = $derived(card[0]!.index)}
          {const named = $derived(subjects(card))}
          {const indexes = $derived(card.map((c) => c.index))}
          <li
            class="entry"
            data-code={entry.code}
            data-severity={entry.severity}
            data-count={card.length}
            data-shown={indexes.includes(shown ?? -1) || undefined}
          >
            <span class="icon" data-severity={entry.severity}>
              <Icon name={icon(entry.severity)} label={{ key: `maps.editor.validation.severity.${entry.severity}` }} />
            </span>
            <div class="text">
              <Text msg={{ key: validationKey(entry.code, "title"), params: params(entry) }} role="bodyStrong" />
              {#if named.length > 0}
                <ul class="subjects" data-subjects>
                  {#each named as subject, i (i)}
                    <li><Text msg={subject} role="callout" /></li>
                  {/each}
                </ul>
              {/if}
              <Text msg={{ key: validationKey(entry.code, "body"), params: params(entry) }} role="footnote" tone="secondary" />
              <div class="actions">
                {#if entry.featureRefs.length > 0 && onShow !== undefined}
                  <Button
                    variant="tertiary"
                    size="md"
                    icon="map.fit"
                    label={{ key: "maps.editor.validation.show", params: { count: entry.featureRefs.length } }}
                    onPress={() => onShow(index)}
                  />
                {/if}
                {#if entry.fix !== undefined && onFix !== undefined}
                  <Button variant="secondary" size="md" label={{ key: "maps.editor.validation.fix" }} onPress={() => onFix(index)} />
                {/if}
              </div>
              {#if acknowledged !== undefined && entry.severity === "warning"}
                <Checkbox
                  label={{
                    key: card.length === 1 ? "maps.editor.validation.acknowledge" : "maps.editor.validation.acknowledgeAll",
                  }}
                  checked={indexes.every((i) => acknowledged.has(i))}
                  onChange={(checked) => {
                    for (const i of indexes) onAcknowledge?.(i, checked);
                  }}
                />
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>

<style>
  .validation {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .clean {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .entries {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
    border-inline-start: 4px solid transparent;
  }

  .entry[data-severity="error"] {
    background: var(--wp-sys-status-danger-container);
    border-inline-start-color: var(--wp-sys-status-danger-fg);
  }

  .entry[data-severity="warning"] {
    background: var(--wp-sys-status-warning-container);
    border-inline-start-color: var(--wp-sys-status-warning-fg);
  }

  .entry[data-shown] {
    box-shadow: inset 0 0 0 2px var(--wp-sys-focus-ring);
  }

  .icon {
    display: inline-flex;
    flex: none;
    padding-block-start: 2px;
    color: var(--wp-sys-status-info-fg);
  }

  .icon[data-severity="error"] {
    color: var(--wp-sys-status-danger-fg);
  }

  .icon[data-severity="warning"] {
    color: var(--wp-sys-status-warning-fg);
  }

  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .actions:empty {
    display: none;
  }

  .subjects {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: var(--wp-space-050) var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .subjects li {
    display: flex;
    min-inline-size: 0;
  }

  .subjects li::before {
    content: "·";
    margin-inline-end: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }
</style>
