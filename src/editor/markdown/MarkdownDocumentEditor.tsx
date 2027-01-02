import type { ComponentProps } from "react";
import { MarkdownCodeEditor } from "./MarkdownCodeEditor";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import type { EditorTab } from "../../types";

type MarkdownDocumentEditorProps = Omit<ComponentProps<typeof MarkdownCodeEditor>, "tabKey" | "value" | "startInBody" | "onChange" | "onSave"> & {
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
      startInBody={tab.isVirtual && (tab.content === "# " + tab.stem + "\n" || tab.content === "# " + tab.stem + "\n\n")}
      onChange={(content) => changeMarkdown(content, tab.id)}
      onSave={() => {
        void save(tab.id).then((saved) => { if (saved) onSaved(); });
      }}
    />
  );
}

