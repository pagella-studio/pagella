// A grouped figure's rendered caption can omit the group number and normalize
// spacing. Change only the corresponding title in the original Markdown.
export function captionTitleRange(source: string, displayed: string, title: string) {
  if (!title) return source === displayed ? { sourceFrom: 0, sourceTo: source.length, displayFrom: 0, displayTo: displayed.length } : null;
  const sourceFrom = source.lastIndexOf(title);
  const displayFrom = displayed.lastIndexOf(title);
  if (sourceFrom < 0 || displayFrom < 0) return null;
  return { sourceFrom, sourceTo: sourceFrom + title.length, displayFrom, displayTo: displayFrom + title.length };
}

export function captionTitleText(value: string) {
  // A caption must remain on one Markdown line. Preserve intentional spaces
  // and escape only unescaped syntax characters that end the alt-text range.
  return value.replace(/\r\n|\r|\n/g, " ").replace(/\\.|[\]\\]/g, token => token.length === 1 ? "\\" + token : token);
}
