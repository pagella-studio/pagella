const HEADING_NUM_PREFIX_RE = /^(?:\d+(?:\.\d+)+\.?|\d+[.、])[\s、]*/;

export function stripHeadingNumberPrefix(title: string): string {
  const cleaned = title.trim().replace(HEADING_NUM_PREFIX_RE, "").trim();
  return cleaned || title.trim();
}

export function headingLabel(title: string, lvl: number, counters: number[], autoNumber: boolean) {
  const rawTitleNoBold = title
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
    .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, "$1")
    .trim();
  let numPrefix = "";
  if (autoNumber) {
    const expMatch = rawTitleNoBold.match(/^(\d+(?:\.\d+){1,5})(?=[\s、．.]|$)/);
    if (expMatch) {
      const segs = expMatch[1].split(".").map((n) => Math.max(1, parseInt(n, 10) || 1));
      for (let k = 0; k < Math.min(lvl, segs.length); k++) {
        counters[k] = segs[k];
      }
      for (let k = segs.length; k < lvl; k++) {
        counters[k] = Math.max(1, counters[k] + (k === lvl - 1 ? 1 : 0));
      }
      for (let j = lvl; j < 6; j++) counters[j] = 0;
    } else {
      for (let k = 0; k < lvl - 1; k++) {
        if (counters[k] <= 0) counters[k] = 1;
      }
      counters[lvl - 1] += 1;
      for (let j = lvl; j < 6; j++) counters[j] = 0;
    }
    numPrefix = counters.slice(0, lvl).join(".") + " ";
  }
  const cleanTitle = autoNumber
    ? stripHeadingNumberPrefix(rawTitleNoBold)
    : rawTitleNoBold;
  return { cleanTitle, numPrefix };
}

export function manualNumberLength(title: string) {
  return title.trim().length - stripHeadingNumberPrefix(title).length;
}
