import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { EditorView } from "@codemirror/view";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { t, useI18n } from "../../i18n";
import type { ContentStatItem } from "../../types";
import { updatePreviewErrorStats } from "../../utils/previewStats";
import { createCrossReferenceProvider } from "../crossReferenceProvider";
import {
  createWorkspaceReferenceIndex,
  useWorkspaceReferenceTargets,
} from "../crossReference/useWorkspaceReferenceTargets";
import type { CorePluginApi, ReferenceProvider } from "../pluginManager";
import { PreviewServicesContext } from "../previewContext";
import type { EditorToolContext } from "../workspaceTabs";
import {
  analyzeDocumentGrammar,
  normalizeGrammarSettings,
  type GrammarDiagnostic,
  type GrammarSettings,
} from "./grammarAnalyzer";
import {
  clearGrammarDiagnostics,
  getDocumentDiagnostics,
  getGrammarSettings,
  publishDocumentDiagnostics,
  setGrammarSettings,
  subscribeGrammarSettings,
} from "./grammarStore";
import { editorGrammarExtension, setGrammarDiagnostics } from "./editorGrammarExtension";
import { GrammarSettingsPage } from "./GrammarSettingsPage";
import "./grammarCheck.css";

export const GRAMMAR_CHECK_PLUGIN_ID = "core.grammar-check";

function diagnosticsToStatItems(diagnostics: readonly GrammarDiagnostic[]): ContentStatItem[] {
  return diagnostics.map((diag) => ({
    id: diag.id,
    label: diag.message,
    detail: diag.raw.trim().slice(0, 80) || undefined,
    line: diag.line,
    from: diag.from,
    to: diag.to,
    kind: diag.category,
  }));
}

function safeDispatchDiagnostics(view: EditorView, diagnostics: readonly GrammarDiagnostic[]) {
  if (!view.dom.isConnected) return;
  try {
    view.dispatch({ effects: setGrammarDiagnostics.of(diagnostics) });
  } catch {
    // View may be in the middle of tearing down.
  }
}

function GrammarSyncBridge({
  context,
  fallbackProvider,
  index,
  trackedViews,
}: {
  context: EditorToolContext;
  fallbackProvider: ReferenceProvider;
  index: ReturnType<typeof createWorkspaceReferenceIndex>;
  trackedViews: Set<EditorView>;
}) {
  const { locale } = useI18n();
  const { tabs } = useWorkspaceDocuments();
  const previewServices = useContext(PreviewServicesContext);
  const grammarSettings = useSyncExternalStore(subscribeGrammarSettings, getGrammarSettings);

  const { document: doc, editorViews, settings } = context;
  const { recognition } = settings;
  const provider = previewServices?.referenceProvider ?? fallbackProvider;

  const documentViews = useMemo(
    () => editorViews.filter((view) => view.state.facet(editorDocumentPath) === doc.path),
    [doc.path, editorViews],
  );
  const viewsRef = useRef<readonly EditorView[]>(documentViews);
  viewsRef.current = documentViews;

  const workspace = useWorkspaceReferenceTargets(
    context.workspaceTrees,
    tabs,
    doc.path,
    provider,
    index,
    recognition,
  );

  // Immediately hydrate newly mounted views (e.g. split view or live/source switch)
  useEffect(() => {
    const cached = getDocumentDiagnostics(doc.path);
    for (const view of documentViews) {
      trackedViews.add(view);
      safeDispatchDiagnostics(view, cached);
    }
    return () => {
      for (const view of documentViews) {
        trackedViews.delete(view);
      }
    };
  }, [doc.path, documentViews, trackedViews]);

  const prevDocPathRef = useRef<string | null>(null);

  useEffect(() => {
    const isNewDoc = prevDocPathRef.current !== doc.path;
    prevDocPathRef.current = doc.path;
    const delayMs = isNewDoc ? 0 : 180;

    const timer = window.setTimeout(() => {
      const localTargets = grammarSettings.enableSyntaxCheck
        ? provider.extractTargets(doc.content, recognition, doc.path || doc.name)
        : undefined;
      const referenceWarnings =
        grammarSettings.enableSyntaxCheck && localTargets
          ? provider.unresolvedLines?.(
              doc.content,
              recognition,
              [...localTargets, ...workspace.targets],
              !workspace.indexing,
              localTargets,
            )
          : undefined;

      const diagnostics = analyzeDocumentGrammar({
        markdown: doc.content,
        settings: grammarSettings,
        referenceWarnings,
        localTargets,
      });

      publishDocumentDiagnostics(doc.path, diagnostics);
      updatePreviewErrorStats(diagnosticsToStatItems(diagnostics));
      for (const view of viewsRef.current) {
        safeDispatchDiagnostics(view, diagnostics);
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    doc.content,
    doc.name,
    doc.path,
    grammarSettings,
    locale,
    provider,
    recognition,
    workspace.indexing,
    workspace.targets,
  ]);

  useEffect(() => () => {
    for (const view of viewsRef.current) {
      safeDispatchDiagnostics(view, []);
    }
  }, []);

  return null;
}

export function activateGrammarCheck(api: CorePluginApi): void {
  const initialSettings = normalizeGrammarSettings(api.getSettings());
  setGrammarSettings(initialSettings);

  const fallbackProvider = createCrossReferenceProvider();
  const workspaceIndex = createWorkspaceReferenceIndex(fallbackProvider, api.workspace.readFile);
  const trackedViews = new Set<EditorView>();

  const handleUpdateSettings = (next: GrammarSettings) => {
    const normalized = setGrammarSettings(next);
    api.setSettings({
      enableSyntaxCheck: normalized.enableSyntaxCheck,
      enableForbiddenWords: normalized.enableForbiddenWords,
      forbiddenWords: normalized.forbiddenWords,
    });
  };

  api.registerSettingsPage({
    id: "settings",
    get label() {
      return t("grammar.settingsTitle");
    },
    get keywords() {
      return t("grammar.settingsKeywords");
    },
    after: "editor",
    render: () => <GrammarSettingsPage onUpdateSettings={handleUpdateSettings} />,
  });

  api.registerEditorExtension(editorGrammarExtension);

  api.registerEditorTool({
    id: "grammar-sync",
    keepMounted: true,
    renderButton: () => null,
    renderOverlay: (context) => (
      <GrammarSyncBridge
        context={context}
        fallbackProvider={fallbackProvider}
        index={workspaceIndex}
        trackedViews={trackedViews}
      />
    ),
  });

  api.onUnload(() => {
    workspaceIndex.dispose();
    const activeView = api.editor.getView();
    if (activeView) trackedViews.add(activeView);
    for (const view of trackedViews) {
      safeDispatchDiagnostics(view, []);
    }
    trackedViews.clear();
    clearGrammarDiagnostics();
    updatePreviewErrorStats([]);
  });
}
