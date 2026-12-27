import { snippetCompletion, type Completion } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";

function plain(label: string, detail: string): Completion {
  return { label, detail, apply: label };
}

function snip(label: string, detail: string, template: string): Completion {
  return snippetCompletion(template, { label, detail });
}

/**
 * A compact, curated LaTeX palette rather than a full package dump. Commands
 * with arguments use snippet placeholders so Tab / Shift-Tab move between
 * fields after accepting a candidate.
 */
export const MATH_COMPLETIONS: readonly Completion[] = [
  // Structure and layout
  snip("\\frac", "分数", "\\frac{${}}{${}}"),
  snip("\\dfrac", "大号分数", "\\dfrac{${}}{${}}"),
  snip("\\tfrac", "小号分数", "\\tfrac{${}}{${}}"),
  snip("\\sqrt", "平方根", "\\sqrt{${}}"),
  snip("\\sqrt[n]", "n 次根", "\\sqrt[${}]{${}}"),
  snip("\\sum", "求和", "\\sum_{${}}^{${}} ${}"),
  snip("\\prod", "连乘", "\\prod_{${}}^{${}} ${}"),
  snip("\\int", "定积分", "\\int_{${}}^{${}} ${}"),
  snip("\\iint", "二重积分", "\\iint_{${}} ${}"),
  snip("\\iiint", "三重积分", "\\iiint_{${}} ${}"),
  snip("\\oint", "环路积分", "\\oint_{${}} ${}"),
  snip("\\lim", "极限", "\\lim_{${}} ${}"),
  snip("\\left(", "自适应圆括号", "\\left(${}\\right)"),
  snip("\\left[", "自适应方括号", "\\left[${}\\right]"),
  snip("\\left\\{", "自适应花括号", "\\left\\{${}\\right\\}"),
  snip("\\begin{aligned}", "多行对齐", "\\begin{aligned}\n${}\n\\end{aligned}"),
  snip(
    "\\begin{cases}",
    "分段函数",
    "\\begin{cases}\n${} & ${} \\\\\n${} & ${}\n\\end{cases}"
  ),
  snip(
    "\\begin{pmatrix}",
    "圆括号矩阵",
    "\\begin{pmatrix}\n${} & ${} \\\\\n${} & ${}\n\\end{pmatrix}"
  ),
  snip(
    "\\begin{bmatrix}",
    "方括号矩阵",
    "\\begin{bmatrix}\n${} & ${} \\\\\n${} & ${}\n\\end{bmatrix}"
  ),
  snip("\\tag", "公式编号", "\\tag{${}}"),

  // Accents and delimiters
  snip("\\hat", "尖帽", "\\hat{${}}"),
  snip("\\widehat", "宽尖帽", "\\widehat{${}}"),
  snip("\\bar", "上横线", "\\bar{${}}"),
  snip("\\overline", "宽上横线", "\\overline{${}}"),
  snip("\\underline", "下划线", "\\underline{${}}"),
  snip("\\tilde", "波浪号", "\\tilde{${}}"),
  snip("\\widetilde", "宽波浪号", "\\widetilde{${}}"),
  snip("\\dot", "单点导数", "\\dot{${}}"),
  snip("\\ddot", "双点导数", "\\ddot{${}}"),
  snip("\\vec", "向量", "\\vec{${}}"),
  snip("\\overset", "上方标注", "\\overset{${}}{${}}"),
  snip("\\underset", "下方标注", "\\underset{${}}{${}}"),

  // Fonts and text
  snip("\\mathrm", "直立体", "\\mathrm{${}}"),
  snip("\\mathbf", "粗体", "\\mathbf{${}}"),
  snip("\\mathit", "斜体", "\\mathit{${}}"),
  snip("\\mathcal", "花体", "\\mathcal{${}}"),
  snip("\\mathbb", "双线体", "\\mathbb{${}}"),
  snip("\\mathsf", "无衬线体", "\\mathsf{${}}"),
  snip("\\mathtt", "等宽体", "\\mathtt{${}}"),
  snip("\\boldsymbol", "粗体符号", "\\boldsymbol{${}}"),
  snip("\\text", "正文字", "\\text{${}}"),
  snip("\\textbf", "粗体正文字", "\\textbf{${}}"),
  snip("\\operatorname", "自定义算子", "\\operatorname{${}}"),

  // Greek letters
  plain("\\alpha", "α"),
  plain("\\beta", "β"),
  plain("\\gamma", "γ"),
  plain("\\Gamma", "Γ"),
  plain("\\delta", "δ"),
  plain("\\Delta", "Δ"),
  plain("\\epsilon", "ϵ"),
  plain("\\varepsilon", "ε"),
  plain("\\zeta", "ζ"),
  plain("\\eta", "η"),
  plain("\\theta", "θ"),
  plain("\\vartheta", "ϑ"),
  plain("\\Theta", "Θ"),
  plain("\\iota", "ι"),
  plain("\\kappa", "κ"),
  plain("\\lambda", "λ"),
  plain("\\Lambda", "Λ"),
  plain("\\mu", "μ"),
  plain("\\nu", "ν"),
  plain("\\xi", "ξ"),
  plain("\\Xi", "Ξ"),
  plain("\\pi", "π"),
  plain("\\Pi", "Π"),
  plain("\\rho", "ρ"),
  plain("\\varrho", "ϱ"),
  plain("\\sigma", "σ"),
  plain("\\varsigma", "ς"),
  plain("\\Sigma", "Σ"),
  plain("\\tau", "τ"),
  plain("\\upsilon", "υ"),
  plain("\\Upsilon", "Υ"),
  plain("\\phi", "ϕ"),
  plain("\\varphi", "φ"),
  plain("\\Phi", "Φ"),
  plain("\\chi", "χ"),
  plain("\\psi", "ψ"),
  plain("\\Psi", "Ψ"),
  plain("\\omega", "ω"),
  plain("\\Omega", "Ω"),

  // Operators, relations and common symbols
  plain("\\partial", "偏导 ∂"),
  plain("\\nabla", "梯度算子 ∇"),
  plain("\\infty", "无穷 ∞"),
  plain("\\times", "乘 ×"),
  plain("\\cdot", "点乘 ·"),
  plain("\\div", "除 ÷"),
  plain("\\pm", "正负 ±"),
  plain("\\mp", "负正 ∓"),
  plain("\\leq", "小于等于 ≤"),
  plain("\\geq", "大于等于 ≥"),
  plain("\\neq", "不等于 ≠"),
  plain("\\approx", "约等于 ≈"),
  plain("\\equiv", "恒等于 ≡"),
  plain("\\sim", "相似 ∼"),
  plain("\\propto", "正比于 ∝"),
  plain("\\in", "属于 ∈"),
  plain("\\notin", "不属于 ∉"),
  plain("\\subset", "真子集 ⊂"),
  plain("\\subseteq", "子集 ⊆"),
  plain("\\cup", "并集 ∪"),
  plain("\\cap", "交集 ∩"),
  plain("\\to", "趋于 →"),
  plain("\\rightarrow", "右箭头 →"),
  plain("\\leftarrow", "左箭头 ←"),
  plain("\\Rightarrow", "推出 ⇒"),
  plain("\\Leftrightarrow", "等价 ⇔"),
  plain("\\forall", "任意 ∀"),
  plain("\\exists", "存在 ∃"),
  plain("\\ldots", "省略号 …"),
  plain("\\cdots", "居中省略号 ⋯"),
  plain("\\dots", "省略号 …"),

  // Functions
  plain("\\sin", "正弦"),
  plain("\\cos", "余弦"),
  plain("\\tan", "正切"),
  plain("\\cot", "余切"),
  plain("\\sec", "正割"),
  plain("\\csc", "余割"),
  plain("\\arcsin", "反正弦"),
  plain("\\arccos", "反余弦"),
  plain("\\arctan", "反正切"),
  plain("\\sinh", "双曲正弦"),
  plain("\\cosh", "双曲余弦"),
  plain("\\tanh", "双曲正切"),
  plain("\\ln", "自然对数"),
  plain("\\log", "对数"),
  plain("\\exp", "指数函数"),
  plain("\\max", "最大值"),
  plain("\\min", "最小值"),
  plain("\\sup", "上确界"),
  plain("\\inf", "下确界"),
  plain("\\arg", "辐角"),
  plain("\\det", "行列式"),
];

/**
 * Lightweight, error-tolerant check for whether the caret sits inside `$...$`
 * or `$$...$$`. Unlike the syntax highlighter it also recognizes an opening
 * delimiter that has not been closed yet, which is exactly when the user needs
 * command candidates while typing. Fenced and inline code stay excluded.
 */
function delimiterContext(
  state: EditorState,
  pos: number
): { math: boolean; code: boolean } {
  const safePos = Math.min(Math.max(pos, 0), state.doc.length);
  const targetLine = state.doc.lineAt(safePos);
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inDisplay = false;
  let inInline = false;
  let inCode = false;
  let codeTicks = 0;

  for (let lineNo = 1; lineNo <= targetLine.number; lineNo++) {
    const line = state.doc.line(lineNo);
    const full = line.text;
    const trimmed = full.trimStart();
    const isTarget = lineNo === targetLine.number;

    if (!inDisplay && !inInline && !inCode) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (inFence) {
        if (
          fenceMatch &&
          fenceMatch[1][0] === fenceChar &&
          fenceMatch[1].length >= fenceLen
        ) {
          inFence = false;
        }
        if (isTarget) return { math: false, code: true };
        continue;
      }
      if (fenceMatch) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
        fenceLen = fenceMatch[1].length;
        if (isTarget) return { math: false, code: true };
        continue;
      }
    }
    if (inFence) {
      if (isTarget) return { math: false, code: true };
      continue;
    }

    const limit = isTarget ? safePos - line.from : full.length;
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

    if (!isTarget) {
      // Inline code/math delimiters do not normally continue onto the next line.
      inInline = false;
      inCode = false;
    }
  }

  return { math: inDisplay || inInline, code: inCode || inFence };
}

export function isPositionInMath(state: EditorState, pos: number): boolean {
  return delimiterContext(state, pos).math;
}

export function isPositionInCode(state: EditorState, pos: number): boolean {
  return delimiterContext(state, pos).code;
}
