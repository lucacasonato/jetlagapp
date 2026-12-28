// The room a side panel takes (04 §5.3). On wide windows a blocking or
// persistent sheet is a panel at the end edge. It reserves its width on the
// element it is drawn over, so the content reflows beside it instead of being
// covered: the element gets `data-wp-side-panel` (`open`, or `collapsed` for
// the slim tab that brings it back), and the sheet's styles turn that into an
// end padding. The panel itself is drawn in that padding.

export type SidePanelState = "open" | "collapsed";

/** The attribute that asks for the room. */
export const SIDE_PANEL_ATTRIBUTE = "data-wp-side-panel";

const claims = new WeakMap<Element, Map<symbol, SidePanelState>>();

function apply(host: Element): void {
  const states = [...(claims.get(host)?.values() ?? [])];
  if (states.includes("open")) {
    host.setAttribute(SIDE_PANEL_ATTRIBUTE, "open");
  } else if (states.includes("collapsed")) {
    host.setAttribute(SIDE_PANEL_ATTRIBUTE, "collapsed");
  } else {
    host.removeAttribute(SIDE_PANEL_ATTRIBUTE);
  }
}

/**
 * Reserves room for a side panel on `host` until the returned function is
 * called. Several panels on one host take the room of the widest.
 */
export function reserveSidePanel(
  host: Element,
  state: SidePanelState,
): () => void {
  const id = Symbol("side-panel");
  let map = claims.get(host);
  if (map === undefined) {
    map = new Map();
    claims.set(host, map);
  }
  map.set(id, state);
  apply(host);
  return () => {
    claims.get(host)?.delete(id);
    apply(host);
  };
}
