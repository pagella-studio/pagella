import type { CorePluginApi } from "../pluginManager";
import { createWritingSuggestionsExtension } from "./writingSuggestionsExtension";

export const WRITING_SUGGESTIONS_PLUGIN_ID = "core.writing-suggestions";

export function activateWritingSuggestions(api: CorePluginApi) {
  api.registerEditorExtension(createWritingSuggestionsExtension(() => api.getRecognition()));
}
