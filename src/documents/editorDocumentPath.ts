import { Facet } from "@codemirror/state";

export const editorDocumentPath = Facet.define<string, string | undefined>({
  combine: (paths) => paths[0],
});
