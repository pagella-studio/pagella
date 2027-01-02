import { useState, useSyncExternalStore } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useI18n } from "../../i18n";
import type { GrammarSettings } from "./grammarAnalyzer";
import { getGrammarSettings, subscribeGrammarSettings } from "./grammarStore";

interface GrammarSettingsPageProps {
  onUpdateSettings: (next: GrammarSettings) => void;
}

function sameWordKey(word: string): string {
  const trimmed = word.trim();
  return /[A-Za-z]/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

export function GrammarSettingsPage({ onUpdateSettings }: GrammarSettingsPageProps) {
  const { t } = useI18n();
  const settings = useSyncExternalStore(subscribeGrammarSettings, getGrammarSettings);
  const [draft, setDraft] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const toggleSyntax = () => {
    onUpdateSettings({
      ...settings,
      enableSyntaxCheck: !settings.enableSyntaxCheck,
    });
  };

  const toggleForbidden = () => {
    onUpdateSettings({
      ...settings,
      enableForbiddenWords: !settings.enableForbiddenWords,
    });
  };

  const handleAddWord = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setInputError(t("grammar.forbiddenRequired"));
      return;
    }
    const key = sameWordKey(trimmed);
    if (settings.forbiddenWords.some((w) => sameWordKey(w) === key)) {
      setInputError(t("grammar.forbiddenDuplicate"));
      return;
    }
    onUpdateSettings({
      ...settings,
      forbiddenWords: [...settings.forbiddenWords, trimmed],
    });
    setDraft("");
    setInputError(null);
  };

  const startEdit = (index: number) => {
    setEditingIndex(index);
    setEditDraft(settings.forbiddenWords[index] ?? "");
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingIndex(null);
    setEditDraft("");
    setEditError(null);
  };

  const commitEdit = (index: number) => {
    const trimmed = editDraft.trim();
    if (!trimmed) {
      setEditError(t("grammar.forbiddenRequired"));
      return;
    }
    const key = sameWordKey(trimmed);
    const duplicate = settings.forbiddenWords.some(
      (word, i) => i !== index && sameWordKey(word) === key,
    );
    if (duplicate) {
      setEditError(t("grammar.forbiddenDuplicate"));
      return;
    }
    const nextWords = settings.forbiddenWords.slice();
    nextWords[index] = trimmed;
    onUpdateSettings({
      ...settings,
      forbiddenWords: nextWords,
    });
    cancelEdit();
  };

  const handleDeleteWord = (index: number) => {
    const nextWords = settings.forbiddenWords.filter((_, i) => i !== index);
    if (editingIndex === index) {
      cancelEdit();
    } else if (editingIndex !== null && editingIndex > index) {
      setEditingIndex(editingIndex - 1);
    }
    onUpdateSettings({
      ...settings,
      forbiddenWords: nextWords,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight text-(--text-primary)">
          {t("grammar.settingsTitle")}
        </h1>
        <p className="text-[12.5px] text-(--text-secondary) mt-1">
          {t("grammar.settingsDesc")}
        </p>
      </div>

      <section className="pagella-settings-card border space-y-(--pagella-list-gap) divide-y divide-(--border-subtle) overflow-hidden">
        <div className="px-4 py-3.5 flex items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-(--text-primary)">
              {t("grammar.enableSyntax")}
            </div>
            <div className="text-[12px] text-(--text-secondary) mt-0.5">
              {t("grammar.enableSyntaxDesc")}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={t("grammar.enableSyntax")}
            aria-checked={settings.enableSyntaxCheck}
            onClick={toggleSyntax}
            className="pagella-switch-track relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0"
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                settings.enableSyntaxCheck ? "translate-x-4.5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="px-4 py-3.5 flex items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-(--text-primary)">
              {t("grammar.enableForbidden")}
            </div>
            <div className="text-[12px] text-(--text-secondary) mt-0.5">
              {t("grammar.enableForbiddenDesc")}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={t("grammar.enableForbidden")}
            aria-checked={settings.enableForbiddenWords}
            onClick={toggleForbidden}
            className="pagella-switch-track relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0"
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                settings.enableForbiddenWords ? "translate-x-4.5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>

      <section className="pagella-settings-card border p-4 space-y-3.5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[13.5px] font-semibold text-(--text-primary)">
                {t("grammar.forbiddenTitle")}
              </h2>
              {settings.forbiddenWords.length > 0 && (
                <span className="inline-flex items-center justify-center min-w-5 h-4.5 px-1.5 rounded-full bg-(--surface-2) text-[11px] font-mono tabular-nums text-(--text-secondary)">
                  {settings.forbiddenWords.length}
                </span>
              )}
            </div>
            <p className="text-[12px] text-(--text-secondary) mt-0.5">
              {t("grammar.forbiddenDesc")}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (inputError) setInputError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleAddWord();
                }
              }}
              placeholder={t("grammar.forbiddenPlaceholder")}
              className="flex-1 min-w-0 h-8.5 rounded-(--pagella-radius-md) pagella-settings-control border px-3 text-[12.5px] text-(--text-primary) placeholder:text-(--text-secondary) focus:outline-none focus:border-(--pagella-accent)"
            />
            <button
              type="button"
              onClick={handleAddWord}
              className="pagella-primary h-8.5 px-3 rounded-(--pagella-radius-md) text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t("grammar.forbiddenAdd")}</span>
            </button>
          </div>
          {inputError && (
            <div role="alert" className="text-[11.5px] text-(--pagella-danger) px-0.5">
              {inputError}
            </div>
          )}
        </div>

        {settings.forbiddenWords.length === 0 ? (
          <div className="rounded-(--pagella-radius-md) border border-dashed border-(--border-subtle) py-6 text-center text-[12px] text-(--text-secondary)">
            {t("grammar.forbiddenEmpty")}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {settings.forbiddenWords.map((word, index) => {
              const isEditing = editingIndex === index;
              return (
                <div
                  key={`${word}:${index}`}
                  className="inline-flex flex-col gap-1 max-w-full rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-1) px-2.5 py-1.5 transition-colors"
                >
                  {isEditing ? (
                    <>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          autoFocus
                          value={editDraft}
                          onChange={(e) => {
                            setEditDraft(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              commitEdit(index);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              cancelEdit();
                            }
                          }}
                          className="h-6.5 w-36 max-w-full rounded-(--pagella-radius-sm) border border-(--pagella-accent) bg-(--surface-0) px-2 text-[12px] text-(--text-primary) focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => commitEdit(index)}
                          title={t("grammar.forbiddenSave")}
                          aria-label={t("grammar.forbiddenSave")}
                          className="w-6.5 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--pagella-ok) hover:bg-(--pagella-ok-fill) cursor-pointer shrink-0 transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={cancelEdit}
                          title={t("grammar.forbiddenCancel")}
                          aria-label={t("grammar.forbiddenCancel")}
                          className="w-6.5 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer shrink-0 transition-colors"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      {editError && (
                        <div role="alert" className="text-[11px] text-(--pagella-danger)">
                          {editError}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-medium text-(--text-primary) break-all">
                        {word}
                      </span>
                      <div className="flex items-center gap-0.5 shrink-0 border-l border-(--border-subtle) pl-1.5">
                        <button
                          type="button"
                          onClick={() => startEdit(index)}
                          title={t("grammar.forbiddenEdit")}
                          aria-label={`${t("grammar.forbiddenEdit")} ${word}`}
                          className="w-6 h-6 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer transition-colors"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteWord(index)}
                          title={t("grammar.forbiddenDelete")}
                          aria-label={`${t("grammar.forbiddenDelete")} ${word}`}
                          className="w-6 h-6 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-danger-fill) hover:text-(--pagella-danger) cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
