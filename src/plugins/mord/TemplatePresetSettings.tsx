import { useState } from "react";
import { Check, FileText, FileUp, Pencil, Plus, Trash2 } from "lucide-react";
import { t, useI18n } from "../../i18n";
import { usePresetCatalog } from "../../presetCatalog";
import { createDefaultMasterPreset, DEFAULT_MASTER_PRESET_ID, isBuiltinMdPreset } from "../../presets";
import type { MdToWordRules } from "../../types";

/** Create a brand-new master from the built-in defaults, never from the active preset. */
function createNewMasterPreset(
  existingPresets: Pick<MdToWordRules, "name">[],
  presetId: string
): MdToWordRules {
  const existingNames = new Set(existingPresets.map((preset) => preset.name.trim()));
  const prefix = t("mord.templates.newMasterPrefix");
  let index = 1;
  let name = `${prefix}${index}`;
  while (existingNames.has(name)) {
    index += 1;
    name = `${prefix}${index}`;
  }
  return {
    ...createDefaultMasterPreset(),
    preset_id: presetId,
    name,
    description: t("mord.templates.newMasterDesc"),
  };
}

export function TemplatePresetSettings() {
  const { t: tr } = useI18n();
  const { catalog, active: activeMdPreset, update } = usePresetCatalog();
  const displayPresetName = (preset: MdToWordRules) =>
    isBuiltinMdPreset(preset) ? tr("mord.templates.defaultMasterName") : preset.name;
  const mdToWordPresets = catalog.presets;
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);

  function handleCreateNewMaster() {
    const baseId = `custom_${Date.now()}`;
    update((current) => {
      const ids = new Set(current.presets.map(({ preset_id }) => preset_id));
      let id = baseId;
      for (let suffix = 1; ids.has(id); suffix += 1) id = `${baseId}_${suffix}`;
      const preset = createNewMasterPreset(current.presets, id);
      return { presets: [...current.presets, preset], activeMdToWordPresetId: id };
    });
  }

  function onSelectMdPreset(id: string) {
    update((current) => current.activeMdToWordPresetId === id || !current.presets.some(({ preset_id }) => preset_id === id)
      ? current
      : { ...current, activeMdToWordPresetId: id });
  }

  function onDeleteMdPreset(id: string) {
    if (id === DEFAULT_MASTER_PRESET_ID) return;
    update((current) => {
      const presets = current.presets.filter(({ preset_id }) => preset_id !== id);
      if (presets.length === current.presets.length) return current;
      return {
        presets,
        activeMdToWordPresetId: current.activeMdToWordPresetId === id
          ? presets[0]?.preset_id ?? DEFAULT_MASTER_PRESET_ID
          : current.activeMdToWordPresetId,
      };
    });
  }

  function startRenamePreset(preset: MdToWordRules) {
    if (isBuiltinMdPreset(preset)) return;
    setRenamingPresetId(preset.preset_id);
  }

  function commitRenamePreset(preset: MdToWordRules, name: string) {
    const nextName = name.trim();
    if (nextName && nextName !== preset.name && !isBuiltinMdPreset(preset)) {
      update((current) => ({
        ...current,
        presets: current.presets.map((entry) => entry.preset_id === preset.preset_id
          ? { ...entry, name: nextName }
          : entry),
      }));
    }
    setRenamingPresetId(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-(--text-primary)">
            {tr("mord.templates.title")}
          </h1>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleCreateNewMaster}
            title={tr("mord.templates.createTitle")}
            className="h-8 px-3 pagella-primary text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus aria-hidden="true" className="w-3.5 h-3.5" />
            <span>{tr("mord.templates.createBtn")}</span>
          </button>
        </div>
      </div>

      {/* Program-generated master summary */}
      <section className="space-y-3">
        <h2 className="text-[13.5px] font-semibold text-(--text-primary)">
          {tr("mord.templates.currentSection")}
        </h2>
        <div className="pagella-settings-card border p-4 flex items-center gap-2">
          <FileText aria-hidden="true" className="w-4 h-4 text-(--text-secondary) shrink-0" />
          <span className="text-[13.5px] font-semibold text-(--text-primary) truncate">
            {displayPresetName(activeMdPreset)}
          </span>
        </div>
      </section>

      {/* Saved Presets List */}
      <section className="space-y-3">
        <h2 className="text-[13.5px] font-semibold text-(--text-primary)">
          {tr("mord.templates.listSection", { count: mdToWordPresets.length })}
        </h2>

        {mdToWordPresets.length === 0 ? (
          <div className="rounded-(--pagella-radius-lg) border border-dashed border-(--border-subtle) py-10 text-center space-y-2.5">
            <FileUp aria-hidden="true" className="w-6 h-6 mx-auto text-(--text-secondary)" />
            <div className="text-[13px] text-(--text-secondary)">
              {tr("mord.templates.empty")}
            </div>
          </div>
        ) : (
          <div className="pagella-settings-card border space-y-(--pagella-list-gap) divide-y divide-(--border-subtle) overflow-hidden">
            {mdToWordPresets.map((preset) => {
              const isActive = activeMdPreset.preset_id === preset.preset_id;
              const isBuiltin = isBuiltinMdPreset(preset);
              const isRenaming = renamingPresetId === preset.preset_id;
              return (
                <div
                  key={preset.preset_id}
                  onClick={() => {
                    if (!isRenaming) onSelectMdPreset(preset.preset_id);
                  }}
                  className={`px-4 py-3 flex items-center justify-between gap-4 transition-colors ${
                    isRenaming ? "cursor-default" : "cursor-pointer"
                  } ${
                    isActive
                      ? "bg-(--surface-2)"
                      : "hover:bg-(--pagella-accent-fill)"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          isActive
                            ? "border-(--pagella-accent) bg-(--pagella-primary) text-(--pagella-on-primary)"
                            : "border-(--border-subtle)"
                        }`}
                      >
                        {isActive && <Check aria-hidden="true" className="w-2.5 h-2.5" />}
                      </span>
                      {isRenaming ? (
                        <div
                          className="flex min-w-0 items-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            autoFocus
                            aria-label={tr("mord.templates.nameAria")}
                            defaultValue={preset.name}
                            onFocus={(e) => e.currentTarget.select()}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                              if (e.key === "Enter") {
                                e.preventDefault();
                                e.currentTarget.blur();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                e.currentTarget.dataset.cancelRename = "1";
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={(e) => {
                              if (e.currentTarget.dataset.cancelRename === "1") {
                                setRenamingPresetId(null);
                              } else {
                                commitRenamePreset(preset, e.currentTarget.value);
                              }
                            }}
                            className="h-7 w-[180px] max-w-full rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12.5px] font-medium text-(--text-primary) outline-none focus:border-(--pagella-accent)"
                          />
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-pressed={isActive}
                            className="text-[13px] font-semibold text-(--text-primary) truncate text-left cursor-pointer rounded-(--pagella-radius-sm) focus-visible:outline focus-visible:outline-zinc-500"
                          >
                            {displayPresetName(preset)}
                          </button>
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded-(--pagella-radius-sm) text-[10px] bg-(--surface-2) text-(--text-primary) font-medium">
                              {tr("mord.templates.activeBadge")}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {!isBuiltin && !isRenaming && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={tr("mord.templates.deleteAria", { name: preset.name })}
                        title={tr("common.delete")}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteMdPreset(preset.preset_id);
                        }}
                        className="w-7.5 h-7.5 rounded-(--pagella-radius-md) pagella-settings-control border text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={tr("mord.templates.renameAria", { name: preset.name })}
                        title={tr("explorer.rename")}
                        onClick={(e) => {
                          e.stopPropagation();
                          startRenamePreset(preset);
                        }}
                        className="w-7.5 h-7.5 rounded-(--pagella-radius-md) pagella-settings-control border text-(--text-secondary) hover:bg-(--pagella-accent-fill) flex items-center justify-center cursor-pointer"
                      >
                        <Pencil aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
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
