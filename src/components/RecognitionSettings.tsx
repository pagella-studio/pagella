import { useState } from "react";
import { Plus, X } from "lucide-react";
import {
  bibliographyContentSlot, bibliographyNumberSlot, bibliographySlot,
  defaults, groups, recognition, resolveRecognition, validationError, type Recognition,
} from "../utils/recognition";
import { useI18n, type MessageKey } from "../i18n";

const fields = [
  ["figures", "recognition.field.figures"],
  ["tables", "recognition.field.tables"],
  ["equations", "recognition.field.equations"],
  ["separators", "recognition.field.separators"],
] as const;

const groupLabelKeys: Record<string, MessageKey> = {
  figureCaptions: "recognition.group.figureCaptions",
  tableCaptions: "recognition.group.tableCaptions",
  figureReferences: "recognition.group.figureReferences",
  tableReferences: "recognition.group.tableReferences",
  equationReferences: "recognition.group.equationReferences",
};

const input = "h-8 min-w-0 w-full rounded-md border border-zinc-200 dark:border-[#39393d] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-zinc-500 dark:focus:border-zinc-400";
const muted = "text-xs text-zinc-500 dark:text-zinc-400";
const quiet = muted + " cursor-pointer hover:text-zinc-950 dark:hover:text-white";
const icon = "inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 " + quiet;

type Props = { value?: Recognition; update: (value: Recognition) => void };

type Field = typeof fields[number][0];
const row = "grid grid-cols-[6.75rem_minmax(0,1fr)] gap-x-3 items-start px-4 py-2.5";
const syntaxColumns = "grid min-w-0 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-2";
const add = icon + " border border-dashed border-zinc-300 dark:border-zinc-600 shrink-0";
const separatorNameKeys: Record<string, MessageKey> = {
  "-": "recognition.sep.hyphen",
  "—": "recognition.sep.emDash",
  "–": "recognition.sep.enDash",
  ".": "recognition.sep.dot",
  "．": "recognition.sep.fullDot",
};

// The engine stores labels as words and separators as individual characters.
function splitItems(field: Field, text: string) {
  return field === "separators" ? Array.from(text.trim()) : text.split(/[\s,，]+/).filter(Boolean);
}

function ExamplePreview({ label, example, config, invalid }: {
  label: string;
  example: string;
  config: Recognition;
  invalid: boolean;
}) {
  const { t } = useI18n();
  const [sample, setSample] = useState<string | null>(null);
  const value = sample ?? example;
  const result = invalid
    ? t("recognition.fixSyntaxFirst")
    : value.trim()
      ? recognition(config).trial(value)
      : t("recognition.enterSample");
  return <div className="min-w-0 space-y-1">
    <input className={input} aria-label={t("recognition.sampleAria", { label })} title={t("recognition.sampleTitle")}
      value={value} onChange={e => setSample(e.target.value)} />
    <output aria-label={t("recognition.resultAria", { label })} className={"block break-words " + muted}>{result}</output>
  </div>;
}

export function RecognitionSettings({ value, update }: Props) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => resolveRecognition(value));
  const [pending, setPending] = useState<{ key: Field; text: string } | null>(null);
  const [previewReset, setPreviewReset] = useState(0);
  const customized = (Object.keys(defaults) as (keyof Recognition)[]).some(
    key => JSON.stringify(draft[key]) !== JSON.stringify(defaults[key])
  );
  const error = validationError(draft);
  const number = `2${draft.separators[0] ?? "-"}1`;

  function change(next: Recognition) {
    setDraft(next);
    if (!validationError(next)) update(next);
  }

  return <section className="space-y-3 text-[13px] text-zinc-900 dark:text-zinc-100" aria-labelledby="syntax-title">
    <header className="flex items-center justify-between gap-3">
      <h2 id="syntax-title" className="text-[13.5px] font-semibold">{t("recognition.title")}</h2>
      <button type="button" className={quiet + " disabled:opacity-40 disabled:cursor-default"}
        disabled={!customized && !pending} onClick={() => {
          setPending(null);
          setPreviewReset(count => count + 1);
          change(defaults);
        }}>{t("recognition.resetDefaults")}</button>
    </header>
    <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
      {fields.map(([key, labelKey]) => {
        const label = t(labelKey);
        const items = splitItems(key, draft[key]);
        const separator = key === "separators";
        const join = (values: string[]) => values.join(separator ? "" : " ");
        const editing = pending?.key === key;
        const additions = editing ? splitItems(key, pending.text) : [];
        const combined = [...items, ...additions];
        const candidate = { ...draft, [key]: join(combined) };
        const issue = !additions.length ? "" :
          separator && new Set(combined).size !== combined.length ? t("recognition.duplicateSep") :
          validationError(candidate);
        function commit() {
          if (issue) return;
          if (additions.length) change(candidate);
          setPending(null);
        }
        return <div key={key} className={row}>
          <span className="font-medium leading-7">{label}</span>
          <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5 min-w-0">
            {items.map((item, i) =>
              <span key={item} className="inline-flex items-center gap-1 h-7 max-w-full rounded-md bg-zinc-100 dark:bg-[#2c2c2f] pl-2 pr-1 text-xs">
                <span className={"truncate " + (separator ? "min-w-3 text-center text-sm" : "")}
                  title={separator ? (separatorNameKeys[item] ? t(separatorNameKeys[item]) : item) : item}>{item}</span>
                <button type="button" aria-label={t("recognition.removeItemAria", { label, item })} disabled={items.length === 1}
                  title={items.length === 1 ? t("recognition.keepAtLeastOne", { label }) : t("recognition.removeItemTitle", { label })}
                  className={quiet + " p-0.5 disabled:opacity-30 disabled:cursor-default"}
                  onClick={() => change({ ...draft, [key]: join(items.filter((_, j) => i !== j)) })}><X size={12} /></button>
              </span>)}
            {editing ?
              <input autoFocus aria-label={t("recognition.newItemAria", { label })} placeholder={t("recognition.inputEnter")} maxLength={120}
                className="h-7 w-24 rounded-md border border-zinc-400 dark:border-zinc-600 px-2 text-xs outline-none bg-transparent"
                value={pending.text} onChange={e => setPending({ key, text: e.target.value })}
                onBlur={commit}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") { e.preventDefault(); commit(); }
                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setPending(null); }
                }} />
              : <button type="button" aria-label={t("recognition.addItem", { label })} title={t("recognition.addItem", { label })} onClick={() => setPending({ key, text: "" })}
                  className={add}><Plus size={14} /></button>}
            {issue && <p role="alert" className="w-full text-xs text-amber-600 dark:text-amber-400">{issue}</p>}
          </div>
        </div>;
      })}
      <div className={row + " py-2"}>
        <div className={syntaxColumns + " col-start-2 " + muted}>
          <span>{t("recognition.templateCol")}</span>
          <span>{t("recognition.previewCol")}</span>
        </div>
      </div>
      {groups.map(([field, rawName, slot]) => {
        const name = groupLabelKeys[field] ? t(groupLabelKeys[field]) : rawName;
        const templates = draft[field].length ? draft[field] : [""];
        const isTable = field === "tableCaptions";
        const tag = splitItems(isTable ? "tables" : "figures", isTable ? draft.tables : draft.figures)[0] ?? (isTable ? "表" : "图");
        return <div className={row} key={field}>
          <span className="font-medium leading-8">{name}</span>
          <div className="min-w-0 space-y-2">
            {templates.map((template, index) => {
              const label = templates.length === 1 ? name : `${name} ${index + 1}`;
              const caption = template
                .replace(slot, `${tag} ${number}`)
                .replace("{标题}", isTable ? t("recognition.sampleTableTitle") : t("recognition.sampleFigureTitle"));
              const example = field === "figureCaptions" ? `![${caption}](${t("recognition.sampleImageFile")})` : caption;
              return <div key={index} className={syntaxColumns}>
                <input aria-label={t("recognition.templateAria", { name, index: index + 1 })} className={input} value={template} maxLength={80}
                  placeholder={defaults[field][0]} onChange={e => change({
                    ...draft,
                    [field]: templates.map((existing, i) => i === index ? e.target.value : existing),
                  })} />
                <ExamplePreview key={previewReset} label={label} example={example}
                  config={{ ...draft, [field]: [template] }} invalid={!!error} />
              </div>;
            })}
          </div>
        </div>;
      })}
      {([
        ["bibliographyReference", t("recognition.bibRef"), draft.bibliographyReference.replace(bibliographySlot, "1")],
        ["bibliographyDefinition", t("recognition.bibDef"), draft.bibliographyDefinition
          .replace(bibliographyNumberSlot, "1").replace(bibliographyContentSlot, t("recognition.bibSample"))],
      ] as const).map(([field, label, example]) =>
        <div className={row} key={field}>
          <span className="font-medium leading-8">{label}</span>
          <div className={syntaxColumns}>
            <input className={input} value={draft[field]} maxLength={80}
              aria-label={t("recognition.bibTemplateAria", { label })} placeholder={defaults[field]}
              onChange={e => change({ ...draft, [field]: e.target.value })} />
            <ExamplePreview key={previewReset} label={label} config={draft} invalid={!!error} example={example} />
          </div>
        </div>
      )}
      {error && <p role="alert" className="px-4 py-2 text-xs text-amber-600 dark:text-amber-400">{t("recognition.unsavedError", { error })}</p>}
    </div>
  </section>;
}
