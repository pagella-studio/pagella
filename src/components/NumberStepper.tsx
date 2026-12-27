import React from "react";
import { ChevronUp, ChevronDown } from "lucide-react";
import { SelectMenu } from "./SelectMenu";

interface NumberStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  widthClass?: string;
  title?: string;
}

/**
 * Unified dark/light-aware numeric input with custom stacked up/down buttons,
 * replacing inconsistent native browser number spinners.
 */
export const NumberStepper: React.FC<NumberStepperProps> = ({
  value,
  onChange,
  min = 0,
  max = 999,
  step = 1,
  widthClass = "w-[74px]",
  title,
}) => {
  const decimals = step < 1 ? (String(step).split(".")[1]?.length || 1) : 0;

  const clampAndRound = (raw: number) => {
    const clamped = Math.min(max, Math.max(min, raw));
    const factor = Math.pow(10, decimals);
    return Math.round(clamped * factor) / factor;
  };

  const adjust = (delta: number) => {
    onChange(clampAndRound((Number.isFinite(value) ? value : 0) + delta));
  };

  return (
    <div
      title={title}
      className={`inline-flex items-stretch h-8 ${widthClass} rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] overflow-hidden focus-within:border-zinc-500 dark:focus-within:border-[#63666c] transition-colors`}
    >
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const parsed = parseFloat(e.target.value);
          if (!Number.isNaN(parsed)) {
            onChange(clampAndRound(parsed));
          }
        }}
        className="w-full min-w-0 bg-transparent pl-2 pr-1 text-[12.5px] font-mono text-zinc-800 dark:text-zinc-100 focus:outline-none"
      />
      <div className="flex flex-col border-l border-zinc-200/80 dark:border-[#353638] w-5 shrink-0 bg-zinc-50/80 dark:bg-[#2a2a2d]">
        <button
          type="button"
          tabIndex={-1}
          onClick={() => adjust(step)}
          className="flex-1 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#353638] hover:text-zinc-900 dark:hover:text-[#f9fafb] transition-colors cursor-pointer"
        >
          <ChevronUp className="w-3 h-3" />
        </button>
        <div className="h-px bg-zinc-200/80 dark:bg-[#353638]" />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => adjust(-step)}
          className="flex-1 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#353638] hover:text-zinc-900 dark:hover:text-[#f9fafb] transition-colors cursor-pointer"
        >
          <ChevronDown className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

export interface WordFontSizeOption {
  label: string;
  pt: number;
}

/**
 * Standard Chinese Microsoft Word font sizes (中文字号 + 常用磅值)
 */
export const WORD_FONT_SIZES: WordFontSizeOption[] = [
  { label: "初号 (42)", pt: 42 },
  { label: "小初 (36)", pt: 36 },
  { label: "一号 (26)", pt: 26 },
  { label: "小一 (24)", pt: 24 },
  { label: "二号 (22)", pt: 22 },
  { label: "小二 (18)", pt: 18 },
  { label: "三号 (16)", pt: 16 },
  { label: "小三 (15)", pt: 15 },
  { label: "四号 (14)", pt: 14 },
  { label: "小四 (12)", pt: 12 },
  { label: "五号 (10.5)", pt: 10.5 },
  { label: "小五 (9)", pt: 9 },
  { label: "六号 (7.5)", pt: 7.5 },
  { label: "小六 (6.5)", pt: 6.5 },
  { label: "七号 (5.5)", pt: 5.5 },
  { label: "八号 (5)", pt: 5 },
  { label: "8 pt", pt: 8 },
  { label: "10 pt", pt: 10 },
  { label: "11 pt", pt: 11 },
  { label: "11.5 pt", pt: 11.5 },
  { label: "12.5 pt", pt: 12.5 },
  { label: "13 pt", pt: 13 },
  { label: "20 pt", pt: 20 },
  { label: "28 pt", pt: 28 },
];

const SORTED_STEP_PTS = Array.from(new Set(WORD_FONT_SIZES.map((s) => s.pt))).sort((a, b) => a - b);

interface WordFontSizePickerProps {
  value: number;
  onChange: (pt: number) => void;
  showStepButtons?: boolean;
}

export const WordFontSizePicker: React.FC<WordFontSizePickerProps> = ({
  value,
  onChange,
  showStepButtons = true,
}) => {
  const hasExact = WORD_FONT_SIZES.some((opt) => Math.abs(opt.pt - value) < 0.01);
  const sizeOptions = [
    ...(!hasExact ? [{ value: String(value), label: `${value} pt` }] : []),
    ...WORD_FONT_SIZES.map((opt) => ({ value: String(opt.pt), label: opt.label })),
  ];

  const stepSize = (dir: 1 | -1) => {
    if (dir === 1) {
      const next = SORTED_STEP_PTS.find((pt) => pt > value + 0.01);
      onChange(next ?? Math.min(72, value + 2));
    } else {
      const prev = [...SORTED_STEP_PTS].reverse().find((pt) => pt < value - 0.01);
      onChange(prev ?? Math.max(6, value - 1));
    }
  };

  return (
    <div className="flex w-full items-center gap-1">
      <SelectMenu
        value={String(value)}
        options={sizeOptions}
        onChange={(next) => onChange(parseFloat(next) || 10.5)}
        ariaLabel="字号"
        className="h-8 flex-1 min-w-0 w-full rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] px-2 text-[12px] text-zinc-800 dark:text-[#f9fafb] focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
      />
      {showStepButtons && (
        <div className="inline-flex shrink-0 items-center rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] overflow-hidden h-8">
          <button
            type="button"
            title="减小字号"
            onClick={() => stepSize(-1)}
            className="px-2 h-full text-[11.5px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2d2d2e] cursor-pointer"
          >
            A<span className="text-[9px] align-top">-</span>
          </button>
          <div className="w-px h-4 bg-zinc-200 dark:bg-[#353638]" />
          <button
            type="button"
            title="增大字号"
            onClick={() => stepSize(1)}
            className="px-2 h-full text-[12px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2d2d2e] cursor-pointer"
          >
            A<span className="text-[9px] align-top">+</span>
          </button>
        </div>
      )}
    </div>
  );
};
