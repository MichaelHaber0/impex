/** What stands in the first element of this name, however large the text: the first opening tag, then the first closing one after it. Written as one expression, `<title>` never closed was looked for from every opening tag to the end of the text (E-1967). */
export function firstElement(xml: string, name: string): string | undefined {
  const open = new RegExp(`<${name}(?=[\\s>])`, "i").exec(xml);
  const from = open ? xml.indexOf(">", open.index) + 1 : 0;
  if (!from) return undefined;
  const close = new RegExp(`</${name}\\s*>`, "gi");
  close.lastIndex = from;
  const end = close.exec(xml);
  return end ? xml.slice(from, end.index) : undefined;
}
