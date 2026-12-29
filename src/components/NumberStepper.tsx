import React from "react";
import { ChevronUp, ChevronDown } from "lucide-react";
import { SelectMenu } from "./SelectMenu";
import { useI18n, type MessageKey } from "../i18n";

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
      className={`inline-flex items-stretch h-8 ${widthClass} rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) overflow-hidden focus-within:border-(--pagella-accent) transition-colors`}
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
        className="w-full min-w-0 bg-transparent pl-1.5 pr-0.5 text-[12px] font-mono tabular-nums text-(--text-primary) focus:outline-none"
      />
      <div className="flex flex-col border-l border-(--border-subtle) w-4.5 shrink-0 bg-(--surface-1)">
        <button
          type="button"
          tabIndex={-1}
          onClick={() => adjust(step)}
          className="flex-1 flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
        >
          <ChevronUp className="w-3 h-3" />
        </button>
        <div className="h-px bg-(--surface-2)" />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => adjust(-step)}
          className="flex-1 flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
        >
          <ChevronDown className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

export interface WordFontSizeOption {
  labelKey?: MessageKey;
  label: string;
  pt: number;
}

/**
 * Standard Chinese Microsoft Word font sizes (中文字号 + 常用磅值)
 */
export const WORD_FONT_SIZES: WordFontSizeOption[] = [
  { labelKey: "fontSize.word.42", label: "42 pt", pt: 42 },
  { labelKey: "fontSize.word.36", label: "36 pt", pt: 36 },
  { labelKey: "fontSize.word.26", label: "26 pt", pt: 26 },
  { labelKey: "fontSize.word.24", label: "24 pt", pt: 24 },
  { labelKey: "fontSize.word.22", label: "22 pt", pt: 22 },
  { labelKey: "fontSize.word.18", label: "18 pt", pt: 18 },
  { labelKey: "fontSize.word.16", label: "16 pt", pt: 16 },
  { labelKey: "fontSize.word.15", label: "15 pt", pt: 15 },
  { labelKey: "fontSize.word.14", label: "14 pt", pt: 14 },
  { labelKey: "fontSize.word.12", label: "12 pt", pt: 12 },
  { labelKey: "fontSize.word.10.5", label: "10.5 pt", pt: 10.5 },
  { labelKey: "fontSize.word.9", label: "9 pt", pt: 9 },
  { labelKey: "fontSize.word.7.5", label: "7.5 pt", pt: 7.5 },
  { labelKey: "fontSize.word.6.5", label: "6.5 pt", pt: 6.5 },
  { labelKey: "fontSize.word.5.5", label: "5.5 pt", pt: 5.5 },
  { labelKey: "fontSize.word.5", label: "5 pt", pt: 5 },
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
  const { t } = useI18n();
  const hasExact = WORD_FONT_SIZES.some((opt) => Math.abs(opt.pt - value) < 0.01);
  const sizeOptions = [
    ...(!hasExact ? [{ value: String(value), label: `${value} pt` }] : []),
    ...WORD_FONT_SIZES.map((opt) => ({
      value: String(opt.pt),
      label: opt.labelKey ? t(opt.labelKey) : opt.label,
    })),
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
        ariaLabel={t("fontSize.ariaLabel")}
        className="h-8 flex-1 min-w-0 w-full rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12px] text-(--text-primary) focus:outline-none focus-visible:border-(--pagella-accent)"
      />
      {showStepButtons && (
        <div className="inline-flex shrink-0 items-center rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) overflow-hidden h-8">
          <button
            type="button"
            title={t("fontSize.decrease")}
            onClick={() => stepSize(-1)}
            className="px-2 h-full text-[11.5px] font-semibold text-(--text-primary) hover:bg-(--pagella-accent-fill) cursor-pointer"
          >
            A<span className="text-[9px] align-top">-</span>
          </button>
          <div className="w-px h-4 bg-(--surface-2)" />
          <button
            type="button"
            title={t("fontSize.increase")}
            onClick={() => stepSize(1)}
            className="px-2 h-full text-[12px] font-semibold text-(--text-primary) hover:bg-(--pagella-accent-fill) cursor-pointer"
          >
            A<span className="text-[9px] align-top">+</span>
          </button>
        </div>
      )}
    </div>
  );
};
