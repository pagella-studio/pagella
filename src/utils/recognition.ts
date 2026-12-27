import defaults from "../../engine/recognition.json";
import { stripHtmlCommentsPreserveLayout } from "./markdownComments";
import { standaloneMarkdownImage } from "./workspaceImages";

export type Recognition = typeof defaults;
export { defaults };
export const bibliographySlot = "{参考文献序号}";
export const bibliographyNumberSlot = "{序号}";
export const bibliographyContentSlot = "{引用内容}";
export const groups = [
  ["references","题注引用","{引用}"],
  ["figureCaptions","图题","{图号}"],
  ["tableCaptions","表题","{表号}"],
] as const;
const escape = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
const literal = (s: string) => escape(s).replace(/ +/g,"[ \\t]+");
const words = (s: string) => s.split(/[\s,，]+/).filter(Boolean);
const alternatives = (a: string[]) => a.sort((a,b) => b.length-a.length).map(escape).join("|");
const key = (kind: string, number: string) => kind + number.replace(/[—–]/g,"-");
const figurePanel = "[（(][a-z][）)]";
const panelLabels = (text: string) => Array.from(text.matchAll(/[（(]([a-z])[）)]/gi), match => "(" + match[1].toLowerCase() + ")");

export function figureGroupKey(panelKey: string) {
  return /^(图.+)\([a-z]\)$/.exec(panelKey)?.[1];
}

export interface FigureGroup {
  panels: number[];
  number: string;
  title: string;
  text: string;
  end: number;
}

export function resolveRecognition(config?: Recognition): Recognition {
  const merged = {...defaults, ...config};
  const current = {
    ...merged,
    figureCaptions: merged.figureCaptions.map(template => template === "**{图号} {标题}**" ? defaults.figureCaptions[0] : template),
    tableCaptions: merged.tableCaptions.map(template => {
      if (template === "**{表号} {标题}**") return defaults.tableCaptions[0];
      return template.startsWith("![") ? template : "![" + template + "]";
    }),
  };
  return validationError(current) ? defaults : current;
}

export function validationError(c: Recognition) {
  const labels = [c.figures,c.tables,c.equations].map(s => words(s.toLowerCase()));
  if (labels.some(a => !a.length || a.some(x => !/^\p{L}+\.?$/u.test(x)))) return "标签请用文字和可选的末尾句点，以空格分开";
  if (new Set([...labels.flat(),"节"]).size !== labels.flat().length+1) return "各类型的标签不能重复，“节”已用于章节";
  if (!c.separators || /[^\-—–.．·:：/、_~]/.test(c.separators)) return "编号分隔符可选 -—–.．·:：/、_~";
  for (const [field,name,slot] of groups) {
    const seen = new Set<string>();
    for (const tpl of c[field]) {
      const tokens = tpl.match(/\{[^{}]*\}/g) || [];
      if (tokens.join("") !== slot+(field==="references"?"":"{标题}") || /[{}]/.test(tpl.replace(/\{[^{}]*\}/g,"")))
        return name+"模板应依次包含 "+slot+(field==="references"?"":" 和 {标题}");
      const id = tpl.replace(/ +/g," ").toLowerCase();
      if (seen.has(id)) return name+"模板重复";
      seen.add(id);
      if (field==="tableCaptions" && !(tpl.startsWith("![") && tpl.endsWith("]"))) {
        return "表题模板需要写在 ![…] 内";
      }
      const body = field==="tableCaptions" ? tpl.slice(2,-1) : tpl;
      const [prefix,rest] = body.split(slot);
      const [middle,end] = field==="references" ? ["",rest] : rest.split("{标题}");
      if (field!=="references" && !middle) return "编号和标题之间需要空格或分隔符";
      if (field==="references" && (!prefix || !end)) return "引用需要明确的起止标记，以免匹配普通正文";
      if (prefix==="[@" || /^ *[!#>|~\x60$<\\]/.test(prefix) || /[\x60$<>\\]|!\[|\]\(|\]\[|\[\^|\[\[/.test(prefix+middle+end) ||
          (prefix.startsWith("[@") && !prefix.startsWith("[@ ")) ||
          (field!=="references" && prefix.startsWith("[@")) ||
          (prefix.includes("*") && !(prefix==="**" && (end==="**" || middle.startsWith("** ")))))
        return name+"可能与 Markdown 或文献引用冲突，请换用成对标记";
    }
  }
  const bibliography = (c.bibliographyReference ?? defaults.bibliographyReference).split(bibliographySlot);
  if (bibliography.length !== 2 || bibliography.some(part => !part.trim() || /[{}\r\n]/.test(part))) {
    return "参考文献模板需要用起止标记包围 {参考文献序号}";
  }
  if (c.references.some(template =>
    template.replace("{引用}", "").trim() === bibliography.join("").trim()
  )) return "参考文献引用与题注引用需要使用不同的标记";
  const definition = c.bibliographyDefinition ?? defaults.bibliographyDefinition;
  if (definition.match(/\{[^{}]*\}/g)?.join("") !== bibliographyNumberSlot + bibliographyContentSlot ||
      /[{}\r\n]/.test(definition.replace(bibliographyNumberSlot, "").replace(bibliographyContentSlot, ""))) {
    return "参考文献格式应依次包含 {序号} 和 {引用内容}";
  }
  if (!definition.split(bibliographyNumberSlot)[1].split(bibliographyContentSlot)[0]) {
    return "参考文献序号和引用内容之间需要分隔符";
  }
  return "";
}

const protectedSpan = /\\.|!\[\[.*?\]\]|!?\[(?:[^\[\]]|\[[^\]]*\])*\](?:\((?:[^()]|\([^)]*\))*\)|\[[^\]]*\])|!\[[^\]]*\]|<[^>]+>|https?:\/\/\S+|\[\^[^\]]+\]|\[@[^\s\]][^\]]*\]|\x60+[^\x60]*\x60+|\$[^$]+\$/g;
const skipReferenceLine = /^(?: {4}|\t| {0,3}(?:#{1,6}\s|\[[^\]]+\]:))/;
const skipDiagnosticLine = /^(?: {4}|\t| {0,3}\[[^\]]+\]:)/;

export function recognition(config?: Recognition, source="") {
  const c = resolveRecognition(config);
  const definitions = new Set(Array.from(source.matchAll(/^ {0,3}\[([^\]]+)\]:/gm), m=>m[1].toLowerCase()));
  const isLink = (s:string) => s.startsWith("[") && s.endsWith("]") && definitions.has(s.slice(1,-1).toLowerCase());
  const fig = alternatives(words(c.figures)), tbl = alternatives(words(c.tables)), eq = alternatives(words(c.equations));
  const isFig = new RegExp("^("+fig+")$","i");
  const num = "\\d+(?:(?:" + alternatives([...c.separators]) + ")\\d+)*";
  const core = "(?:("+fig+"|"+tbl+")[ \\t]*("+num+")((?:[ \\t]*"+figurePanel+")*)|("+eq+")[ \\t]*(?:\\(("+num+")\\)|（("+num+")）)|节[ \\t]*(\\d+(?:\\.\\d+)+))";
  const refs = c.references.map(t=>new RegExp(literal(t).replace(escape("{引用}"),core),"gi"));
  const referenceKind = (label: string, equation: string, section: string) =>
    section ? "节" : equation ? "式" : isFig.test(label) ? "图" : "表";
  const placeholders = c.references.map(template => new RegExp(
    literal(template).replace(escape("{引用}"), `(?:(?:${fig}|${tbl}|${eq}|节)[ \\t]*(?:[(（][ \\t]*)?)?`),
    "gi"
  ));
  const bibliographyPattern = literal(c.bibliographyReference).replace(escape(bibliographySlot), "([ \\t]*[0-9]*[ \\t]*)");
  const bibliographyRefs = new RegExp(bibliographyPattern, "gi");
  const bibliographyFootnote = new RegExp(`^${bibliographyPattern}$`, "i");
  // Markdown permits escaping a colon. Accept either spelling in a definition.
  const definitionPattern = literal(c.bibliographyDefinition.trim().replaceAll("\\:", ":"))
    .replaceAll(":", "\\\\?:")
    .replace(escape(bibliographyNumberSlot), "([0-9]+)")
    .replace(escape(bibliographyContentSlot), "(.+?)");
  const bibliographyEntry = new RegExp("^" + definitionPattern + "$", "i");
  function bibliographyDefinition(line: string) {
    if (/^(?: {4}|\t)/.test(line)) return null;
    const match = bibliographyEntry.exec(line.trim());
    const content = match?.[2].trim();
    return match && content ? {number: match[1], content} : null;
  }
  const captions = (templates: string[], slot: string, labels: string, panel: string) =>
    templates.map(template => new RegExp("^" + literal(template)
      .replace(escape(slot), "(" + labels + ")[ \\t]*(" + num + ")(" + panel + ")")
      .replace(escape("{标题}"), "(\\S(?:.*\\S)?)") + "$", "i"));
  const figures = captions(c.figureCaptions, "{图号}", fig, "(?:[ \\t]*" + figurePanel + ")?");
  const tables = captions(c.tableCaptions, "{表号}", tbl, "");
  function readCaption(text: string, kind: "图" | "表") {
    for (const pattern of kind === "图" ? figures : tables) {
      const m = pattern.exec(text);
      if (m && !/\*\*.+\*\*/.test(m[4])) {
        const panel = panelLabels(m[3])[0] || "";
        return {
          kind,
          key: key(kind, m[2]) + panel,
          label: m[1],
          number: m[2] + panel,
          groupNumber: panel ? m[2] : undefined,
          title: m[4],
          text: m[1] + m[2] + (panel ? " " + panel : "") + " " + m[4],
        };
      }
    }
    return null;
  }
  function caption(s: string) {
    if (/^(?: {4}|\t)/.test(s)) return null;
    const image = standaloneMarkdownImage.exec(s.trim());
    return image ? readCaption(image[1], "图") : readCaption(s.trim(), "表");
  }
  function figureGroup(lines: readonly string[], start: number): FigureGroup | null {
    const first = caption(lines[start] || "");
    if (!first?.groupNumber) return null;
    const groupKey = key("图", first.groupNumber);
    const panels = [start];
    let index = start + 1;
    while (index < lines.length) {
      const raw = lines[index];
      if (!raw.trim()) {
        index++;
        continue;
      }
      const panel = caption(raw);
      if (panel?.groupNumber && figureGroupKey(panel.key) === groupKey) {
        panels.push(index++);
        continue;
      }
      const marker = /^(?: {4}|\t)/.test(raw) ? null : /^!\[(.+)\]$/.exec(raw.trim());
      const title = marker ? readCaption(marker[1], "图") : null;
      if (title?.key === groupKey) {
        return { panels, number: title.number, title: title.title, text: title.text, end: index };
      }
      break;
    }
    return {
      panels, number: first.groupNumber, title: "",
      text: first.label + first.groupNumber, end: panels[panels.length - 1],
    };
  }
  function transform(s:string, found?:(id:string,raw:string)=>void) {
    if (skipReferenceLine.test(s)) return s;
    function prose(part:string) {
      for (const pattern of refs) part=part.replace(pattern,(raw,label,n,sub,eqLabel,en,cn,sec)=>{
        const kind = referenceKind(label, eqLabel, sec);
        if (isLink(raw) || (sub && kind!=="图")) return raw;
        const panels = panelLabels(sub || "");
        for (const panel of panels.length ? panels : [""]) found?.(key(kind,n||en||cn||sec) + panel,raw);
        return sec ? sec+" 节" : eqLabel ? eqLabel+"("+ (en||cn) +")" : label+n+panels.join("");
      });
      return part;
    }
    let last=0, out="";
    for (const m of s.matchAll(protectedSpan)) {
      out+=prose(s.slice(last,m.index))+m[0];
      last=m.index!+m[0].length;
    }
    return out+prose(s.slice(last));
  }
  function referenceTokens(s: string, originalLine = s) {
    const tokens: { key: string | null; raw: string; bibliography: boolean; from: number; to: number }[] = [];
    if (skipDiagnosticLine.test(originalLine)) return tokens;
    const add = (raw: string, id: string | null, bibliography: boolean, from: number) => {
      tokens.push({key: id, raw, bibliography, from, to: from + raw.length});
    };
    const addBibliography = (raw: string, number: string, from: number) => {
      if (raw.startsWith("[^") || !isLink(raw)) {
        add(raw, number.trim() ? "文献" + number.trim() : null, true, from);
      }
    };
    const scanProse = (part: string, offset: number) => {
      for (const pattern of refs) {
        for (const match of part.matchAll(pattern)) {
          const [raw, label, number, sub, equation, en, cn, section] = match;
          const kind = referenceKind(label, equation, section);
          if (!isLink(raw) && (!sub || kind === "图")) {
            const panels = panelLabels(sub || "");
            for (const panel of panels.length ? panels : [""]) {
              add(raw, key(kind, number || en || cn || section) + panel, false, offset + match.index);
            }
          }
        }
      }
      for (const pattern of placeholders) {
        for (const match of part.matchAll(pattern)) if (!isLink(match[0])) {
          add(match[0], null, false, offset + match.index);
        }
      }
      for (const match of part.matchAll(bibliographyRefs)) addBibliography(match[0], match[1], offset + match.index);
    };
    let last = 0;
    for (const span of s.matchAll(protectedSpan)) {
      scanProse(s.slice(last, span.index), last);
      const protectedText = span[0];
      const footnote = protectedText.startsWith("[^") ? bibliographyFootnote.exec(protectedText) : null;
      if (footnote) addBibliography(footnote[0], footnote[1], span.index);
      // Adjacent citations resemble a Markdown reference link. Only skip one
      // when the second bracket actually names a link definition.
      const pair = /^\[([^\]]*)\]\[([^\]]*)\]$/.exec(protectedText);
      if (pair) {
        const destination = pair[2] || pair[1];
        if (destination.startsWith("^") || !definitions.has(destination.toLowerCase())) scanProse(protectedText, span.index);
      }
      last = span.index + protectedText.length;
    }
    scanProse(s.slice(last), last);
    return tokens;
  }
  function trial(s:string) {
    const definition = bibliographyDefinition(s);
    if (definition) return "参考文献条目 · [" + definition.number + "] " + definition.content;
    const cap = caption(s);
    if (cap) return cap.kind+"题 · "+cap.text;
    let hit=false;
    const display=transform(s,()=>{hit=true});
    if (hit) return "引用 · "+display;
    return referenceTokens(s).some(token => token.bibliography) ? "参考文献引用 · " + s : "普通 Markdown";
  }
  return {caption,figureGroup,bibliographyDefinition,normalize:(s:string)=>transform(s),transform,referenceTokens,trial};
}

export interface Issue {path:string; line:number; raw:string; reason:string}
export function referenceIssues(docs:{docPath:string;markdown:string}[], config?:Recognition, math=true) {
  const targets = new Map<string,Issue[]>(), refs: [string,Issue][]=[];
  for (const {docPath:path,markdown} of docs) {
    const source=stripHtmlCommentsPreserveLayout(markdown);
    const syntax=recognition(config,source);
    const figureGroups = new Map<string, Issue>();
    const exactFigures = new Set<string>();
    const fileNum=path.split(/[\\/]/).pop()?.match(/^(\d+\.\d+)[_ -]+/)?.[1];
    let fence="", display=false, hasHeading=false, front=/^---\r?\n/.test(source);
    const add=(id:string,issue:Issue)=>targets.set(id,[...(targets.get(id)||[]),issue]);
    source.split(/\r?\n/).forEach((raw,i)=>{
      const s=raw.trim(), issue={path,line:i+1,raw:s,reason:"目标编号重复"};
      if (front) { if (i && /^(---|\.\.\.)$/.test(s)) front=false; return; }
      const delim=s.match(/^(\x60{3,}|~{3,})/)?.[0];
      if (fence) { if (s.startsWith(fence)) fence=""; return; }
      if (delim) { fence=delim; return; }
      if (display || s.startsWith("$$")) {
        if (math) for (const m of s.matchAll(/\\tag\*?\{([^{}]+)\}/g)) add(key("式",m[1].replace(/[()（）]/g,"").trim()),issue);
        if ((s.match(/\$\$/g)||[]).length%2) display=!display;
        return;
      }
      const h=s.match(/^#{1,6}\s+(\d+(?:\.\d+)+)(?=\s|[、.]\s)/);
      if (h) {add("节"+h[1],issue); if(h[1]===fileNum) hasHeading=true; return;}
      const cap=syntax.caption(raw);
      if (cap) {
        add(cap.key,issue);
        if (cap.groupNumber) {
          const group = key("图", cap.groupNumber);
          if (!figureGroups.has(group)) figureGroups.set(group, issue);
        } else if (cap.kind === "图") exactFigures.add(cap.key);
        return;
      }
      syntax.transform(raw,(id,token)=>refs.push([id,{...issue,raw:token,reason:"未找到目标或目标在导出范围外"}]));
    });
    for (const [group, issue] of figureGroups) {
      if (!exactFigures.has(group)) add(group, issue);
    }
    if (fileNum && !hasHeading) add("节"+fileNum,{path,line:1,raw:fileNum,reason:"文件节号重复"});
  }
  const issues=Array.from(targets.values()).filter(a=>a.length>1).flat();
  const splitFigureGroups = new Set(Array.from(targets.keys(), figureGroupKey));
  for (const [id,issue] of refs) {
    const group = figureGroupKey(id);
    const fallback = group && !splitFigureGroups.has(group) ? targets.get(group) : undefined;
    const count=(targets.get(id) ?? fallback)?.length||0;
    if (count!==1) issues.push(count ? {...issue,reason:"存在多个同编号目标"} : issue);
  }
  return issues;
}
