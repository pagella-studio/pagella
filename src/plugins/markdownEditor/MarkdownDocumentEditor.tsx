import type { ComponentProps } from "react";
import { MarkdownCodeEditor } from "./MarkdownCodeEditor";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import type { EditorTab } from "../../types";

type MarkdownDocumentEditorProps = Omit<ComponentProps<typeof MarkdownCodeEditor>, "tabKey" | "value" | "onChange" | "onSave"> & {
  tab: EditorTab;
  onSaved: () => void;
};

export function MarkdownDocumentEditor({ tab, onSaved, ...props }: MarkdownDocumentEditorProps) {
  const { changeMarkdown, save } = useWorkspaceDocuments();
  return (
    <MarkdownCodeEditor
      {...props}
      tabKey={tab.dockId ?? tab.id}
      value={tab.content}
      onChange={(content) => changeMarkdown(content, tab.id)}
      onSave={() => {
        void save(tab.id).then((saved) => { if (saved) onSaved(); });
      }}
    />
  );
}

