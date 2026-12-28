import { zhCommon } from "./common.ts";
import { zhWorkspace } from "./workspace.ts";
import { zhSettings } from "./settings.ts";
import { zhEditor } from "./editor.ts";
import { zhMord } from "./mord.ts";
import { zhPlugins } from "./plugins.ts";

export const zhCN = {
  ...zhCommon,
  ...zhWorkspace,
  ...zhSettings,
  ...zhEditor,
  ...zhMord,
  ...zhPlugins,
} as const;

export type MessageKey = keyof typeof zhCN;
export type MessageCatalog = Record<MessageKey, string>;
