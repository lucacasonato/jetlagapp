// Ids that tie a field's control to the text around it.

export interface FieldIds {
  readonly control: string;
  readonly supporting: string;
  readonly error: string;
}

export function fieldIds(base: string): FieldIds {
  return {
    control: `${base}-control`,
    supporting: `${base}-supporting`,
    error: `${base}-error`,
  };
}

/** The `aria-describedby` value for the texts a field shows. */
export function describedBy(
  ids: FieldIds,
  shown: {
    readonly supporting: boolean;
    readonly error: boolean;
    readonly extra?: string | undefined;
  },
): string | undefined {
  const list = [
    shown.error ? ids.error : undefined,
    shown.supporting ? ids.supporting : undefined,
    shown.extra,
  ].filter((id) => id !== undefined);
  return list.length === 0 ? undefined : list.join(" ");
}
