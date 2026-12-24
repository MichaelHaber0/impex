/** Does a text fit a pattern in which * stands for anything? Each part is looked for once, after the one before it: as an expression, ten * and a long text never came to an end (E-1966, E-1969). */
export function starMatcher(pattern: string): (text: string) => boolean {
  const parts = pattern.split("*");
  const first = parts.shift()!, last = parts.pop();
  if (last === undefined) return (text) => text === first;
  return (text) => {
    const end = text.length - last.length;
    let at = first.length;
    if (at > end || !text.startsWith(first) || !text.endsWith(last)) return false;
    return parts.every((p) => { const k = text.indexOf(p, at); at = k + p.length; return k >= 0 && at <= end; });
  };
}
