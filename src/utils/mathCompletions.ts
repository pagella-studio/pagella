import { snippetCompletion, type Completion } from "@codemirror/autocomplete";
import type { EditorState, Text } from "@codemirror/state";
import type { ResolvedLocale } from "../i18n";

interface MathCompletionSpec {
  label: string;
  zh: string;
  en: string;
  template?: string;
}

const p = (label: string, zh: string, en: string): MathCompletionSpec => ({ label, zh, en });
const s = (label: string, zh: string, en: string, template: string): MathCompletionSpec => ({ label, zh, en, template });

const MATH_COMPLETION_SPECS: readonly MathCompletionSpec[] = [
  // Structure and layout
  s("\\frac", "分数", "Fraction", "\\frac{${}}{${}}"),
  s("\\dfrac", "大号分数", "Display fraction", "\\dfrac{${}}{${}}"),
  s("\\tfrac", "小号分数", "Text fraction", "\\tfrac{${}}{${}}"),
  s("\\sqrt", "平方根", "Square root", "\\sqrt{${}}"),
  s("\\sqrt[n]", "n 次根", "n-th root", "\\sqrt[${}]{${}}"),
  s("\\sum", "求和", "Summation", "\\sum_{${}}^{${}} ${}"),
  s("\\prod", "连乘", "Product", "\\prod_{${}}^{${}} ${}"),
  s("\\int", "定积分", "Integral", "\\int_{${}}^{${}} ${}"),
  s("\\iint", "二重积分", "Double integral", "\\iint_{${}} ${}"),
  s("\\iiint", "三重积分", "Triple integral", "\\iiint_{${}} ${}"),
  s("\\oint", "环路积分", "Contour integral", "\\oint_{${}} ${}"),
  s("\\lim", "极限", "Limit", "\\lim_{${}} ${}"),
  s("\\left(", "自适应圆括号", "Auto parentheses", "\\left(${}\\right)"),
  s("\\left[", "自适应方括号", "Auto brackets", "\\left[${}\\right]"),
  s("\\left\\{", "自适应花括号", "Auto braces", "\\left\\{${}\\right\\}"),
  s("\\begin{aligned}", "多行对齐", "Aligned lines", "\\begin{aligned}\n${}\n\\end{aligned}"),
  s("\\begin{cases}", "分段函数", "Piecewise cases", "\\begin{cases}\n${} & ${} \\\\\n${} & ${}\n\\end{cases}"),
  s("\\begin{pmatrix}", "圆括号矩阵", "Parenthesized matrix", "\\begin{pmatrix}\n${} & ${} \\\\\n${} & ${}\n\\end{pmatrix}"),
  s("\\begin{bmatrix}", "方括号矩阵", "Bracketed matrix", "\\begin{bmatrix}\n${} & ${} \\\\\n${} & ${}\n\\end{bmatrix}"),
  s("\\tag", "公式编号", "Equation tag", "\\tag{${}}"),

  // Accents and delimiters
  s("\\hat", "尖帽", "Hat", "\\hat{${}}"),
  s("\\widehat", "宽尖帽", "Wide hat", "\\widehat{${}}"),
  s("\\bar", "上横线", "Bar", "\\bar{${}}"),
  s("\\overline", "宽上横线", "Overline", "\\overline{${}}"),
  s("\\underline", "下划线", "Underline", "\\underline{${}}"),
  s("\\tilde", "波浪号", "Tilde", "\\tilde{${}}"),
  s("\\widetilde", "宽波浪号", "Wide tilde", "\\widetilde{${}}"),
  s("\\dot", "单点导数", "Dot derivative", "\\dot{${}}"),
  s("\\ddot", "双点导数", "Double-dot derivative", "\\ddot{${}}"),
  s("\\vec", "向量", "Vector arrow", "\\vec{${}}"),
  s("\\overset", "上方标注", "Overset", "\\overset{${}}{${}}"),
  s("\\underset", "下方标注", "Underset", "\\underset{${}}{${}}"),

  // Fonts and text
  s("\\mathrm", "直立体", "Roman upright", "\\mathrm{${}}"),
  s("\\mathbf", "粗体", "Bold upright", "\\mathbf{${}}"),
  s("\\mathit", "斜体", "Italic", "\\mathit{${}}"),
  s("\\mathcal", "花体", "Calligraphic", "\\mathcal{${}}"),
  s("\\mathbb", "双线体", "Blackboard bold", "\\mathbb{${}}"),
  s("\\mathsf", "无衬线体", "Sans-serif", "\\mathsf{${}}"),
  s("\\mathtt", "等宽体", "Monospace", "\\mathtt{${}}"),
  s("\\boldsymbol", "粗体符号", "Bold symbol", "\\boldsymbol{${}}"),
  s("\\text", "正文字", "Text", "\\text{${}}"),
  s("\\textbf", "粗体正文字", "Bold text", "\\textbf{${}}"),
  s("\\operatorname", "自定义算子", "Custom operator", "\\operatorname{${}}"),

  // Greek letters
  p("\\alpha", "α", "α"),
  p("\\beta", "β", "β"),
  p("\\gamma", "γ", "γ"),
  p("\\Gamma", "Γ", "Γ"),
  p("\\delta", "δ", "δ"),
  p("\\Delta", "Δ", "Δ"),
  p("\\epsilon", "ϵ", "ϵ"),
  p("\\varepsilon", "ε", "ε"),
  p("\\zeta", "ζ", "ζ"),
  p("\\eta", "η", "η"),
  p("\\theta", "θ", "θ"),
  p("\\vartheta", "ϑ", "ϑ"),
  p("\\Theta", "Θ", "Θ"),
  p("\\iota", "ι", "ι"),
  p("\\kappa", "κ", "κ"),
  p("\\lambda", "λ", "λ"),
  p("\\Lambda", "Λ", "Λ"),
  p("\\mu", "μ", "μ"),
  p("\\nu", "ν", "ν"),
  p("\\xi", "ξ", "ξ"),
  p("\\Xi", "Ξ", "Ξ"),
  p("\\pi", "π", "π"),
  p("\\Pi", "Π", "Π"),
  p("\\rho", "ρ", "ρ"),
  p("\\varrho", "ϱ", "ϱ"),
  p("\\sigma", "σ", "σ"),
  p("\\varsigma", "ς", "ς"),
  p("\\Sigma", "Σ", "Σ"),
  p("\\tau", "τ", "τ"),
  p("\\upsilon", "υ", "υ"),
  p("\\Upsilon", "Υ", "Υ"),
  p("\\phi", "ϕ", "ϕ"),
  p("\\varphi", "φ", "φ"),
  p("\\Phi", "Φ", "Φ"),
  p("\\chi", "χ", "χ"),
  p("\\psi", "ψ", "ψ"),
  p("\\Psi", "Ψ", "Ψ"),
  p("\\omega", "ω", "ω"),
  p("\\Omega", "Ω", "Ω"),

  // Operators, relations and common symbols
  p("\\partial", "偏导 ∂", "Partial ∂"),
  p("\\nabla", "梯度算子 ∇", "Nabla ∇"),
  p("\\infty", "无穷 ∞", "Infinity ∞"),
  p("\\times", "乘 ×", "Times ×"),
  p("\\cdot", "点乘 ·", "Center dot ·"),
  p("\\div", "除 ÷", "Division ÷"),
  p("\\pm", "正负 ±", "Plus-minus ±"),
  p("\\mp", "负正 ∓", "Minus-plus ∓"),
  p("\\leq", "小于等于 ≤", "Less or equal ≤"),
  p("\\geq", "大于等于 ≥", "Greater or equal ≥"),
  p("\\neq", "不等于 ≠", "Not equal ≠"),
  p("\\approx", "约等于 ≈", "Approx ≈"),
  p("\\equiv", "恒等于 ≡", "Identical ≡"),
  p("\\sim", "相似 ∼", "Similar ∼"),
  p("\\propto", "正比于 ∝", "Proportional ∝"),
  p("\\in", "属于 ∈", "Element of ∈"),
  p("\\notin", "不属于 ∉", "Not in ∉"),
  p("\\subset", "真子集 ⊂", "Subset ⊂"),
  p("\\subseteq", "子集 ⊆", "Subset or equal ⊆"),
  p("\\cup", "并集 ∪", "Union ∪"),
  p("\\cap", "交集 ∩", "Intersection ∩"),
  p("\\to", "趋于 →", "Maps to →"),
  p("\\rightarrow", "右箭头 →", "Right arrow →"),
  p("\\leftarrow", "左箭头 ←", "Left arrow ←"),
  p("\\Rightarrow", "推出 ⇒", "Implies ⇒"),
  p("\\Leftrightarrow", "等价 ⇔", "If and only if ⇔"),
  p("\\forall", "任意 ∀", "For all ∀"),
  p("\\exists", "存在 ∃", "Exists ∃"),
  p("\\ldots", "省略号 …", "Lower dots …"),
  p("\\cdots", "居中省略号 ⋯", "Center dots ⋯"),
  p("\\dots", "省略号 …", "Ellipsis …"),

  // Functions
  p("\\sin", "正弦", "Sine"),
  p("\\cos", "余弦", "Cosine"),
  p("\\tan", "正切", "Tangent"),
  p("\\cot", "余切", "Cotangent"),
  p("\\sec", "正割", "Secant"),
  p("\\csc", "余割", "Cosecant"),
  p("\\arcsin", "反正弦", "Arcsine"),
  p("\\arccos", "反余弦", "Arccosine"),
  p("\\arctan", "反正切", "Arctangent"),
  p("\\sinh", "双曲正弦", "Hyperbolic sine"),
  p("\\cosh", "双曲余弦", "Hyperbolic cosine"),
  p("\\tanh", "双曲正切", "Hyperbolic tangent"),
  p("\\ln", "自然对数", "Natural log"),
  p("\\log", "对数", "Logarithm"),
  p("\\exp", "指数函数", "Exponential"),
  p("\\max", "最大值", "Maximum"),
  p("\\min", "最小值", "Minimum"),
  p("\\sup", "上确界", "Supremum"),
  p("\\inf", "下确界", "Infimum"),
  p("\\arg", "辐角", "Argument"),
  p("\\det", "行列式", "Determinant"),
];

function buildCompletions(locale: ResolvedLocale): readonly Completion[] {
  return MATH_COMPLETION_SPECS.map((spec) => {
    const detail = locale === "en" ? spec.en : spec.zh;
    return spec.template
      ? snippetCompletion(spec.template, { label: spec.label, detail })
      : { label: spec.label, detail, apply: spec.label };
  });
}

const MATH_COMPLETIONS_BY_LOCALE: Record<ResolvedLocale, readonly Completion[]> = {
  "zh-CN": buildCompletions("zh-CN"),
  en: buildCompletions("en"),
};

/**
 * A compact, curated LaTeX palette rather than a full package dump. Commands
 * with arguments use snippet placeholders so Tab / Shift-Tab move between
 * fields after accepting a candidate.
 */
export const MATH_COMPLETIONS: readonly Completion[] = MATH_COMPLETIONS_BY_LOCALE["zh-CN"];

export function getMathCompletions(locale: ResolvedLocale): readonly Completion[] {
  return MATH_COMPLETIONS_BY_LOCALE[locale] ?? MATH_COMPLETIONS_BY_LOCALE["zh-CN"];
}

export interface DelimiterContext {
  math: boolean;
  code: boolean;
  displayMath: boolean;
}

interface LineBoundaryState {
  inFence: boolean;
  fenceChar: string;
  fenceLen: number;
  inDisplay: boolean;
}

interface DocDelimiterCache {
  /** Entry i stores the block-level delimiter state AFTER line i (1-indexed; index 0 is initial state). */
  lineStates: LineBoundaryState[];
  posCache: Map<number, DelimiterContext>;
}

const docDelimiterCaches = new WeakMap<Text, DocDelimiterCache>();

function getDocDelimiterCache(doc: Text): DocDelimiterCache {
  let cache = docDelimiterCaches.get(doc);
  if (!cache) {
    cache = {
      lineStates: [{ inFence: false, fenceChar: "", fenceLen: 0, inDisplay: false }],
      posCache: new Map(),
    };
    docDelimiterCaches.set(doc, cache);
  }
  return cache;
}

function advanceLineBlockState(prev: LineBoundaryState, full: string): LineBoundaryState {
  let { inFence, fenceChar, fenceLen, inDisplay } = prev;

  // Fast skip for plain prose lines that cannot start/end a fence or display math block.
  if (!inFence && !full.includes("$") && !full.includes("`") && !full.includes("~")) {
    return prev;
  }

  if (!inDisplay) {
    const trimmed = full.trimStart();
    if (trimmed.startsWith("`") || trimmed.startsWith("~")) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (inFence) {
        if (
          fenceMatch &&
          fenceMatch[1][0] === fenceChar &&
          fenceMatch[1].length >= fenceLen
        ) {
          return { inFence: false, fenceChar: "", fenceLen: 0, inDisplay: false };
        }
        return prev;
      }
      if (fenceMatch) {
        return {
          inFence: true,
          fenceChar: fenceMatch[1][0],
          fenceLen: fenceMatch[1].length,
          inDisplay: false,
        };
      }
    }
  }
  if (inFence) return prev;
  if (!full.includes("$")) return prev;

  let inInline = false;
  let inCode = false;
  let codeTicks = 0;
  let i = 0;
  const limit = full.length;
  while (i < limit) {
    const ch = full[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (inDisplay) {
      if (ch === "$" && full[i + 1] === "$" && i + 1 < limit) {
        inDisplay = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (inCode) {
      if (ch === "`") {
        let run = 0;
        while (full[i + run] === "`") run++;
        if (run >= codeTicks) inCode = false;
        i += run;
      } else {
        i++;
      }
      continue;
    }
    if (inInline) {
      if (ch === "$") {
        inInline = false;
        i++;
      } else {
        i++;
      }
      continue;
    }
    if (ch === "`") {
      let run = 0;
      while (full[i + run] === "`") run++;
      inCode = true;
      codeTicks = run;
      i += run;
      continue;
    }
    if (ch === "$") {
      if (full[i + 1] === "$" && i + 1 < limit) {
        inDisplay = true;
        i += 2;
      } else {
        inInline = true;
        i++;
      }
      continue;
    }
    i++;
  }

  if (inDisplay === prev.inDisplay) return prev;
  return { inFence: false, fenceChar: "", fenceLen: 0, inDisplay };
}

/**
 * Lightweight, error-tolerant check for whether the caret sits inside `$...$`
 * or `$$...$$`. Unlike the syntax highlighter it also recognizes an opening
 * delimiter that has not been closed yet, which is exactly when the user needs
 * command candidates while typing. Fenced and inline code stay excluded.
 *
 * Block-level delimiter states (code fences and `$$` display math) are cached
 * per `Text` snapshot across line boundaries so repeated queries at the same
 * or nearby positions avoid redundant full-document scans.
 */
export function getDelimiterContext(
  state: EditorState,
  pos: number
): DelimiterContext {
  const safePos = Math.min(Math.max(pos, 0), state.doc.length);
  const cache = getDocDelimiterCache(state.doc);
  const cached = cache.posCache.get(safePos);
  if (cached) return cached;

  const targetLine = state.doc.lineAt(safePos);
  const neededPrevLine = targetLine.number - 1;
  while (cache.lineStates.length <= neededPrevLine) {
    const lineNo = cache.lineStates.length;
    const prev = cache.lineStates[lineNo - 1];
    cache.lineStates.push(advanceLineBlockState(prev, state.doc.line(lineNo).text));
  }

  let { inFence, fenceChar, fenceLen, inDisplay } = cache.lineStates[neededPrevLine];
  let inInline = false;
  let inCode = false;
  let codeTicks = 0;
  const full = targetLine.text;

  if (!inDisplay) {
    const trimmed = full.trimStart();
    if (trimmed.startsWith("`") || trimmed.startsWith("~")) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (inFence) {
        if (
          fenceMatch &&
          fenceMatch[1][0] === fenceChar &&
          fenceMatch[1].length >= fenceLen
        ) {
          const result: DelimiterContext = { math: false, code: true, displayMath: false };
          cache.posCache.set(safePos, result);
          return result;
        }
      } else if (fenceMatch) {
        const result: DelimiterContext = { math: false, code: true, displayMath: false };
        cache.posCache.set(safePos, result);
        return result;
      }
    }
  }
  if (inFence) {
    const result: DelimiterContext = { math: false, code: true, displayMath: false };
    cache.posCache.set(safePos, result);
    return result;
  }

  const limit = safePos - targetLine.from;
  let i = 0;
  while (i < limit) {
    const ch = full[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (inDisplay) {
      if (ch === "$" && full[i + 1] === "$" && i + 1 < limit) {
        inDisplay = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (inCode) {
      if (ch === "`") {
        let run = 0;
        while (full[i + run] === "`") run++;
        if (run >= codeTicks) inCode = false;
        i += run;
      } else {
        i++;
      }
      continue;
    }
    if (inInline) {
      if (ch === "$") {
        inInline = false;
        i++;
      } else {
        i++;
      }
      continue;
    }
    if (ch === "`") {
      let run = 0;
      while (full[i + run] === "`") run++;
      inCode = true;
      codeTicks = run;
      i += run;
      continue;
    }
    if (ch === "$") {
      if (full[i + 1] === "$" && i + 1 < limit) {
        inDisplay = true;
        i += 2;
      } else {
        inInline = true;
        i++;
      }
      continue;
    }
    i++;
  }

  const result: DelimiterContext = {
    math: inDisplay || inInline,
    code: inCode || inFence,
    displayMath: inDisplay,
  };
  if (cache.posCache.size > 64) cache.posCache.clear();
  cache.posCache.set(safePos, result);
  return result;
}

export function isPositionInMath(state: EditorState, pos: number): boolean {
  return getDelimiterContext(state, pos).math;
}

export function isPositionInCode(state: EditorState, pos: number): boolean {
  return getDelimiterContext(state, pos).code;
}
