// Clients are counted and audited by network, never by full address (05 §5.5):
// an IPv4 /24 or an IPv6 /48.

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const V4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** `192.0.2.0/24`, `2001:db8:1::/48`, or `null` if `address` is not an IP. */
export function ipPrefix(address: string): string | null {
  const mapped = V4_MAPPED.exec(address);
  const text = mapped === null ? address : mapped[1]!;
  const v4 = V4.exec(text);
  if (v4 !== null) {
    const parts = v4.slice(1).map(Number);
    if (parts.some((p) => p > 255)) return null;
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  const groups = expandV6(text);
  if (groups === null) return null;
  return `${groups.slice(0, 3).map((g) => g.toString(16)).join(":")}::/48`;
}

function expandV6(text: string): number[] | null {
  if (!/^[0-9a-f:]+$/i.test(text)) return null;
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const split = (s: string | undefined) =>
    s === undefined || s === "" ? [] : s.split(":");
  const left = split(halves[0]);
  const right = split(halves[1]);
  const gap = 8 - left.length - right.length;
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const groups = [
    ...left,
    ...Array<string>(Math.max(gap, 0)).fill("0"),
    ...right,
  ];
  const numbers = groups.map((g) =>
    /^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN
  );
  return numbers.some(Number.isNaN) ? null : numbers;
}
