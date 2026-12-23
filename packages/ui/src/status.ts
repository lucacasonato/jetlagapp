/** Component maturity (04 §6.7, §7.1). Declared in `parameters.status`. */
export const COMPONENT_STATUSES = ["draft", "beta", "stable"] as const;

export type ComponentStatus = (typeof COMPONENT_STATUSES)[number];

export function isComponentStatus(value: unknown): value is ComponentStatus {
  return COMPONENT_STATUSES.some((status) => status === value);
}
