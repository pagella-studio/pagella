import type { MessageCatalog } from "../zh-CN/index.ts";
import { enCommon } from "./common.ts";
import { enWorkspace } from "./workspace.ts";
import { enSettings } from "./settings.ts";
import { enEditor } from "./editor.ts";
import { enMord } from "./mord.ts";
import { enPlugins } from "./plugins.ts";

export const en = {
  ...enCommon,
  ...enWorkspace,
  ...enSettings,
  ...enEditor,
  ...enMord,
  ...enPlugins,
} as const satisfies MessageCatalog;
