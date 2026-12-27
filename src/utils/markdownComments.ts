/**
 * Remove HTML comments (<!-- ... -->) outside fenced code, inline code and math.
 * Line endings inside removed comments are kept so source line numbers stay stable
 * for outline navigation and preview synchronization.
 */
export function stripHtmlCommentsPreserveLayout(markdown: string, preserveColumns = false): string {
  if (!markdown || !markdown.includes("<!--")) return markdown;

  const out: string[] = [];
  const n = markdown.length;
  let i = 0;
  let lineStart = true;
  let fenceChar = "";
  let fenceLen = 0;

  const consumeLine = (pos: number) => {
    const nl = markdown.indexOf("\n", pos);
    return nl < 0 ? n : nl + 1;
  };

  while (i < n) {
    if (lineStart && !fenceChar) {
      let j = i;
      let indent = 0;
      while (j < n && markdown[j] === " " && indent < 3) {
        j++;
        indent++;
      }
      if (j < n && (markdown[j] === "`" || markdown[j] === "~")) {
        const ch = markdown[j];
        let k = j;
        while (k < n && markdown[k] === ch) k++;
        if (k - j >= 3) {
          const end = consumeLine(k);
          out.push(markdown.slice(i, end));
          i = end;
          lineStart = true;
          fenceChar = ch;
          fenceLen = k - j;
          continue;
        }
      }
    } else if (lineStart && fenceChar) {
      let j = i;
      let indent = 0;
      while (j < n && markdown[j] === " " && indent < 3) {
        j++;
        indent++;
      }
      if (j < n && markdown[j] === fenceChar) {
        let k = j;
        while (k < n && markdown[k] === fenceChar) k++;
        if (k - j >= fenceLen) {
          let m = k;
          while (m < n && (markdown[m] === " " || markdown[m] === "\t" || markdown[m] === "\r")) m++;
          if (m === n || markdown[m] === "\n") {
            const end = m === n ? n : m + 1;
            out.push(markdown.slice(i, end));
            i = end;
            lineStart = true;
            fenceChar = "";
            fenceLen = 0;
            continue;
          }
        }
      }
    }

    if (fenceChar) {
      const ch = markdown[i];
      out.push(ch);
      i++;
      lineStart = ch === "\n";
      continue;
    }

    if (markdown.startsWith("<!--", i)) {
      const close = markdown.indexOf("-->", i + 4);
      const end = close < 0 ? n : close + 3;
      for (let k = i; k < end; k++) {
        if (markdown[k] === "\r" || markdown[k] === "\n") out.push(markdown[k]);
        else if (preserveColumns) out.push(" ");
      }
      i = end;
      lineStart = i > 0 && markdown[i - 1] === "\n";
      continue;
    }

    if (markdown[i] === "`") {
      let k = i;
      while (k < n && markdown[k] === "`") k++;
      const run = markdown.slice(i, k);
      const close = markdown.indexOf(run, k);
      if (close >= 0) {
        const end = close + run.length;
        out.push(markdown.slice(i, end));
        i = end;
        lineStart = markdown[i - 1] === "\n";
        continue;
      }
      out.push(run);
      i = k;
      lineStart = false;
      continue;
    }

    if (markdown[i] === "$") {
      if (markdown.startsWith("$$", i)) {
        const close = markdown.indexOf("$$", i + 2);
        if (close >= 0) {
          const end = close + 2;
          out.push(markdown.slice(i, end));
          i = end;
          lineStart = markdown[i - 1] === "\n";
          continue;
        }
      } else if (i + 1 < n && !/\s/.test(markdown[i + 1])) {
        let k = i + 1;
        let found = false;
        while (k < n && markdown[k] !== "\n") {
          if (
            markdown[k] === "$" &&
            markdown[k - 1] !== "\\" &&
            !/\s/.test(markdown[k - 1])
          ) {
            out.push(markdown.slice(i, k + 1));
            i = k + 1;
            lineStart = false;
            found = true;
            break;
          }
          k++;
        }
        if (found) continue;
      }
    }

    const ch = markdown[i];
    out.push(ch);
    i++;
    lineStart = ch === "\n";
  }

  return out.join("");
}
