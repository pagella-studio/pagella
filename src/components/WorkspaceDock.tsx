import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { useDroppable } from "@dnd-kit/core";
import { BookOpen, FileText, Minus, Plus, Puzzle, Square, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import appIconUrl from "../assets/app-icon.svg";
import type { WorkspaceSide, WorkspaceTabIcon } from "../plugins/workspaceTabs";
import { useI18n } from "../i18n";
import { WorkspaceSplit } from "./WorkspaceSplit";
import { applyThemeToDocument, normalizeThemeMode } from "../theme/colorSchemes";
import { installOverlayScrollbars } from "../utils/overlayScrollbars";
import { installTooltips } from "../utils/tooltips";
import type { ColorSchemeId, ThemeMode } from "../types";

export type WorkspaceDockSide = WorkspaceSide;
export const WORKSPACE_DOCK_SIDES: readonly WorkspaceDockSide[] = ["left", "middle", "right"];
export type DetachedWorkspace = { window: Window; root: HTMLDivElement };
export type WorkspaceTabGroup = { tabs: string[]; active?: string };
export type DetachedWorkspaceGroups = DetachedWorkspace & {
  left: WorkspaceTabGroup;
  middle: WorkspaceTabGroup | null;
  right: WorkspaceTabGroup | null;
  focusedSide: WorkspaceDockSide;
  origins: Record<string, string>;
};

const COLUMBIA_LOGO_PATH = "M47.1 76.2Q47.1 76.2 47.4 76.5Q47.6 76.7 47.9 76.9Q48.2 77.1 48.6 77.2Q48.9 77.3 49.4 77.3Q49.9 77.4 50.4 77.3Q51.0 77.2 51.4 77.1Q51.9 76.9 52.3 76.6Q52.7 76.3 52.7 76.2Q52.7 76.1 52.3 76.2Q51.9 76.3 51.3 76.3Q50.7 76.4 49.9 76.4Q49.1 76.4 48.5 76.3Q47.9 76.3 47.5 76.2Q47.2 76.1 47.1 76.2ZM43.5 72.6Q43.4 72.6 43.4 72.8Q43.5 72.9 43.6 73.0Q43.8 73.1 44.0 73.2Q44.2 73.3 44.8 73.4Q45.4 73.4 46.2 73.4Q47.1 73.4 47.7 73.5Q48.4 73.5 48.7 73.6Q49.1 73.7 50.0 73.7Q50.9 73.7 52.4 73.6Q53.9 73.5 54.8 73.4Q55.7 73.2 56.0 73.1Q56.3 72.9 56.4 72.8Q56.6 72.6 56.5 72.6Q56.5 72.5 56.2 72.5Q56.0 72.5 55.5 72.5Q55.1 72.6 54.5 72.5Q54.0 72.4 53.4 72.1Q52.8 71.9 52.2 71.8Q51.6 71.7 51.0 71.8Q50.4 71.9 49.9 71.9Q49.4 71.9 49.1 71.8Q48.7 71.6 48.1 71.7Q47.4 71.8 46.5 72.1Q45.6 72.4 45.0 72.5Q44.4 72.6 44.0 72.6Q43.6 72.5 43.5 72.6ZM53.0 66.5Q52.9 66.4 52.6 66.4Q52.4 66.3 52.1 66.4Q51.9 66.5 51.6 66.8Q51.3 67.0 51.4 67.1Q51.5 67.2 52.0 67.1Q52.5 66.9 52.7 66.8Q53.0 66.7 53.1 66.6Q53.1 66.6 53.0 66.5ZM46.8 66.5Q46.7 66.6 46.8 66.6Q46.8 66.7 47.1 66.8Q47.3 66.9 47.8 67.1Q48.3 67.2 48.5 67.1Q48.6 67.0 48.4 66.8Q48.1 66.5 47.9 66.4Q47.7 66.2 47.6 66.2Q47.4 66.1 47.3 66.2Q47.1 66.2 47.0 66.3Q46.9 66.4 46.8 66.5ZM32.4 53.2Q31.9 53.1 32.3 53.6Q32.7 54.0 32.8 54.3Q32.8 54.6 32.5 54.7Q32.1 54.8 32.2 54.9Q32.4 55.0 32.9 55.1Q33.5 55.2 33.8 55.3Q34.0 55.4 33.8 55.6Q33.7 55.7 33.6 55.8Q33.6 55.9 33.7 55.9Q33.8 56.0 34.0 56.0Q34.3 56.0 34.7 55.9Q35.1 55.9 35.3 56.0Q35.5 56.0 35.4 56.2Q35.4 56.3 35.8 56.4Q36.2 56.4 37.2 56.4Q38.1 56.4 39.0 56.2Q39.9 56.1 40.8 55.9Q41.7 55.6 42.3 55.6Q42.9 55.5 43.2 55.5Q43.6 55.6 43.6 55.5Q43.7 55.4 43.5 55.2Q43.4 55.0 43.2 54.9Q43.0 54.8 42.8 54.7Q42.6 54.6 41.9 54.6Q41.1 54.6 39.8 54.6Q38.5 54.7 37.1 54.4Q35.7 54.2 34.3 53.7Q32.9 53.2 32.4 53.2ZM67.6 53.1Q67.1 53.1 65.6 53.6Q64.2 54.2 62.8 54.4Q61.4 54.7 60.1 54.6Q58.7 54.6 57.9 54.7Q57.1 54.7 56.9 54.8Q56.6 54.9 56.4 55.1Q56.3 55.2 56.2 55.4Q56.1 55.5 56.2 55.5Q56.4 55.6 56.7 55.5Q57.1 55.5 57.7 55.6Q58.3 55.6 59.1 55.9Q60.0 56.1 60.9 56.2Q61.8 56.4 62.7 56.4Q63.6 56.4 64.1 56.4Q64.5 56.3 64.5 56.2Q64.4 56.0 64.6 56.0Q64.8 55.9 65.2 55.9Q65.7 56.0 65.9 55.9Q66.0 55.8 65.9 55.6Q65.9 55.5 66.1 55.3Q66.4 55.2 66.9 55.1Q67.5 55.0 67.6 54.9Q67.8 54.8 67.4 54.7Q67.1 54.6 67.1 54.3Q67.2 54.0 67.6 53.5Q68.1 53.1 67.6 53.1ZM68.7 47.1Q68.6 47.0 67.8 46.6Q67.0 46.2 66.2 45.9Q65.3 45.7 64.4 45.6Q63.4 45.6 62.3 45.7Q61.2 45.8 60.0 46.1Q58.8 46.3 58.0 46.6Q57.2 46.8 56.8 47.1Q56.5 47.3 56.2 47.6Q55.9 47.9 55.8 48.3Q55.6 48.7 56.6 48.6Q57.6 48.6 59.7 48.1Q61.9 47.6 63.3 47.3Q64.7 47.0 65.4 47.0Q66.0 47.0 66.7 47.0Q67.4 47.1 68.1 47.2Q68.7 47.3 68.7 47.1ZM31.1 47.1Q31.1 47.3 31.9 47.2Q32.6 47.1 33.3 47.0Q34.0 47.0 34.6 47.0Q35.2 47.0 36.5 47.3Q37.9 47.6 40.1 48.1Q42.2 48.6 43.2 48.7Q44.2 48.8 44.1 48.5Q44.0 48.1 43.8 47.8Q43.7 47.6 43.5 47.4Q43.3 47.1 42.4 46.9Q41.6 46.6 40.2 46.2Q38.7 45.9 37.6 45.7Q36.4 45.6 35.5 45.6Q34.6 45.7 33.7 45.9Q32.8 46.2 32.0 46.6Q31.2 47.0 31.1 47.1ZM41.3 5.9Q38.7 6.5 36.8 7.4Q34.9 8.2 33.6 9.1Q32.4 9.9 29.8 12.1Q27.3 14.4 25.3 16.9Q23.3 19.5 21.8 22.4Q20.2 25.3 19.3 27.9Q18.4 30.5 16.9 35.5Q15.5 40.6 14.2 46.4Q12.9 52.1 12.6 54.7Q12.4 57.3 12.4 59.4Q12.4 61.5 13.0 64.6Q13.6 67.8 14.8 69.9Q16.0 72.1 15.4 70.3Q14.7 68.5 14.4 66.1Q14.0 63.8 14.1 61.1Q14.2 58.4 14.8 55.8Q15.4 53.3 15.4 56.9Q15.3 60.6 15.7 63.9Q16.1 67.3 16.9 69.7Q17.6 72.1 18.3 73.4Q18.9 74.6 20.4 76.3Q21.8 78.0 20.9 75.3Q20.0 72.6 19.8 71.4Q19.6 70.1 19.7 68.9Q19.8 67.6 20.9 71.6Q22.1 75.6 22.9 77.2Q23.6 78.7 24.6 79.4Q25.5 80.1 25.1 78.9Q24.7 77.6 25.9 79.4Q27.2 81.2 28.6 81.9Q30.1 82.7 32.2 83.4Q34.2 84.1 33.0 82.1Q31.8 80.0 31.0 77.6Q30.2 75.3 30.4 75.4Q30.6 75.4 31.6 77.4Q32.7 79.3 33.9 78.8Q35.1 78.4 35.9 78.3Q36.8 78.2 36.9 78.4Q37.1 78.5 37.1 81.6Q37.2 84.8 36.7 86.9Q36.2 89.1 35.7 89.9Q35.2 90.8 34.4 91.6Q33.6 92.4 32.1 93.5Q30.5 94.6 32.2 94.0Q34.0 93.4 35.2 92.4Q36.5 91.4 37.5 91.8Q38.5 92.2 40.0 92.4Q41.5 92.5 43.1 92.2Q44.7 91.9 45.9 91.4Q47.2 90.9 49.4 89.8Q51.5 88.6 53.2 87.4Q54.9 86.1 58.1 83.2Q61.3 80.2 61.4 83.3Q61.5 86.4 62.1 88.2Q62.6 90.0 63.1 90.8Q63.6 91.6 64.3 92.2Q64.9 92.8 66.2 93.5Q67.4 94.1 68.4 94.4Q69.4 94.6 67.9 93.5Q66.4 92.5 65.5 91.6Q64.6 90.7 64.1 89.9Q63.6 89.2 63.2 87.1Q62.7 84.9 62.8 81.6Q62.9 78.4 64.1 78.4Q65.3 78.5 66.2 78.9Q67.2 79.3 68.2 77.3Q69.3 75.3 69.5 75.2Q69.6 75.2 68.9 77.5Q68.1 79.9 66.8 82.0Q65.5 84.1 67.8 83.4Q70.0 82.6 71.9 81.6Q73.8 80.6 74.8 79.8Q75.9 79.1 76.7 77.5Q77.5 76.0 78.3 73.9Q79.1 71.9 79.6 69.8Q80.1 67.6 80.2 68.6Q80.2 69.5 80.0 71.2Q79.8 72.8 78.9 75.4Q78.0 78.0 79.0 77.1Q80.0 76.1 81.2 74.1Q82.5 72.1 83.2 69.8Q84.0 67.5 84.5 64.0Q84.9 60.5 84.9 56.4Q84.8 52.4 85.4 55.1Q86.0 57.8 86.1 60.5Q86.1 63.2 85.8 65.2Q85.5 67.2 85.1 68.6Q84.7 70.0 85.5 68.5Q86.2 66.9 86.7 65.2Q87.2 63.5 87.4 60.2Q87.5 56.8 87.1 53.3Q86.6 49.8 85.5 45.1Q84.4 40.4 82.5 34.0Q80.6 27.6 79.3 24.8Q78.0 21.9 76.2 19.1Q74.4 16.4 72.2 14.1Q70.0 11.8 67.4 9.9Q64.7 8.0 62.5 7.1Q60.4 6.1 58.4 5.7Q56.5 5.3 54.7 5.3Q52.9 5.3 51.6 5.6Q50.2 5.9 48.5 5.6Q46.8 5.3 45.4 5.3Q43.9 5.3 41.3 5.9ZM76.4 48.8Q76.6 49.0 76.9 49.4Q77.1 49.7 77.3 50.3Q77.4 50.9 77.5 51.6Q77.5 52.4 77.4 53.2Q77.3 54.1 77.0 54.9Q76.7 55.8 76.4 56.7Q76.0 57.5 75.5 58.3Q75.1 59.1 75.0 58.7Q74.9 58.4 75.1 56.8Q75.4 55.3 75.6 53.9Q75.7 52.5 75.8 51.2Q75.9 50.0 76.0 49.3Q76.1 48.7 76.2 48.6Q76.3 48.6 76.4 48.8ZM23.5 48.7Q23.6 48.7 23.7 48.8Q23.8 48.9 23.9 49.5Q24.0 50.2 24.1 51.5Q24.1 52.8 24.3 54.2Q24.5 55.6 24.8 57.1Q25.0 58.5 24.9 58.9Q24.9 59.3 24.4 58.5Q24.0 57.8 23.6 57.0Q23.2 56.1 22.9 55.2Q22.6 54.2 22.5 53.4Q22.4 52.6 22.4 51.9Q22.4 51.2 22.4 50.7Q22.4 50.2 22.5 49.9Q22.6 49.7 22.8 49.4Q22.9 49.2 23.1 49.0Q23.3 48.8 23.5 48.7ZM38.8 31.7Q39.1 32.1 39.4 34.1Q39.6 36.1 39.8 37.6Q40.1 39.1 40.4 40.0Q40.6 40.9 41.0 41.8Q41.4 42.7 41.8 43.5Q42.2 44.3 42.5 44.7Q42.9 45.1 43.2 45.1Q43.6 45.1 43.6 44.5Q43.6 43.9 43.2 42.6Q42.9 41.3 42.7 40.1Q42.6 38.9 42.5 37.8Q42.5 36.7 42.7 36.9Q42.9 37.1 43.3 38.5Q43.7 40.0 44.1 41.2Q44.5 42.4 44.9 43.3Q45.4 44.2 46.6 44.7Q47.9 45.2 50.1 45.2Q52.2 45.3 53.2 44.7Q54.3 44.1 54.2 42.9Q54.1 41.7 54.2 41.7Q54.4 41.6 54.8 42.8Q55.2 44.0 55.9 44.5Q56.6 45.1 57.5 45.0Q58.5 44.9 59.0 44.2Q59.4 43.5 59.5 42.2Q59.5 40.9 59.5 39.7Q59.4 38.4 59.4 37.2Q59.3 35.9 59.4 35.8Q59.6 35.7 59.9 36.6Q60.3 37.6 60.7 38.9Q61.0 40.1 61.4 41.6Q61.7 43.1 62.0 43.8Q62.3 44.6 62.6 44.6Q62.9 44.6 63.0 44.5Q63.2 44.5 63.2 44.4Q63.3 44.3 63.3 43.7Q63.3 43.1 63.2 41.9Q63.2 40.7 63.4 40.8Q63.6 40.8 63.9 42.1Q64.3 43.4 64.9 44.1Q65.6 44.8 66.4 44.9Q67.3 45.1 68.0 45.2Q68.8 45.4 69.4 45.6Q70.1 45.8 70.4 46.7Q70.7 47.6 70.8 49.2Q70.8 50.9 70.7 52.3Q70.6 53.7 70.5 55.0Q70.3 56.3 70.0 57.5Q69.7 58.8 69.3 60.1Q68.9 61.3 68.5 62.3Q68.1 63.2 67.8 63.8Q67.5 64.4 67.1 65.0Q66.8 65.6 66.4 66.1Q66.0 66.6 66.1 66.7Q66.1 66.8 66.6 66.5Q67.1 66.3 67.6 66.0Q68.0 65.7 68.4 65.4Q68.8 65.0 69.0 64.9Q69.2 64.8 69.2 64.9Q69.3 65.1 69.1 65.6Q68.9 66.1 68.6 67.1Q68.2 68.0 67.7 69.0Q67.2 70.1 66.5 71.2Q65.9 72.4 64.9 73.6Q63.9 74.9 62.7 76.2Q61.5 77.5 60.3 78.6Q59.1 79.7 57.9 80.6Q56.8 81.5 55.7 82.1Q54.6 82.8 53.6 83.2Q52.6 83.7 51.8 83.9Q50.9 84.1 50.2 84.2Q49.5 84.2 48.9 84.1Q48.2 84.1 47.6 83.9Q47.0 83.7 46.3 83.4Q45.6 83.1 44.8 82.6Q44.1 82.2 43.2 81.6Q42.4 81.1 41.5 80.4Q40.6 79.6 39.7 78.8Q38.8 78.0 37.9 77.1Q36.9 76.1 36.2 75.3Q35.5 74.5 35.0 73.9Q34.5 73.2 34.0 72.5Q33.5 71.7 33.0 70.8Q32.5 69.9 32.1 69.0Q31.6 68.0 31.2 67.0Q30.9 66.0 30.7 65.4Q30.5 64.9 30.6 64.8Q30.6 64.8 31.1 65.0Q31.6 65.3 32.4 65.9Q33.3 66.5 33.4 66.2Q33.4 66.0 32.8 64.9Q32.1 63.8 31.5 62.6Q31.0 61.5 30.6 60.3Q30.2 59.1 29.9 57.7Q29.6 56.4 29.4 54.8Q29.1 53.3 29.1 51.8Q29.0 50.4 29.0 48.9Q29.0 47.5 29.1 46.8Q29.2 46.0 29.4 45.9Q29.6 45.8 30.4 45.6Q31.2 45.4 32.7 45.1Q34.2 44.8 34.9 44.3Q35.6 43.9 35.6 43.2Q35.6 42.6 35.7 41.8Q35.8 41.1 35.9 40.1Q36.1 39.2 36.3 38.3Q36.4 37.4 36.6 36.6Q36.9 35.9 37.2 34.8Q37.5 33.8 38.0 32.6Q38.5 31.4 38.8 31.7ZM43.2 30.4Q43.8 29.9 45.1 30.0Q46.3 30.1 47.7 30.2Q49.1 30.2 50.6 30.2Q52.1 30.2 53.3 30.2Q54.5 30.1 55.4 30.1Q56.3 30.0 56.8 30.4Q57.4 30.9 57.5 31.9Q57.7 32.9 57.1 33.5Q56.5 34.1 55.2 34.3Q53.8 34.5 52.0 34.6Q50.2 34.6 47.9 34.6Q45.7 34.5 44.5 34.5Q43.3 34.4 43.2 34.3Q43.1 34.2 43.0 33.6Q42.9 33.0 42.8 31.9Q42.7 30.9 43.2 30.4ZM33.3 27.1Q34.1 27.0 35.4 27.5Q36.6 28.0 36.9 28.8Q37.3 29.6 36.8 30.8Q36.4 32.0 35.5 32.4Q34.6 32.7 33.2 32.3Q31.9 31.9 31.3 31.4Q30.8 30.9 30.9 30.4Q31.1 29.8 31.4 29.2Q31.7 28.6 32.1 27.9Q32.5 27.2 33.3 27.1ZM66.0 27.0Q66.3 27.3 66.9 28.3Q67.4 29.3 67.9 30.2Q68.3 31.2 68.5 32.2Q68.8 33.1 68.7 33.3Q68.6 33.5 68.2 32.9Q67.7 32.3 66.7 32.2Q65.7 32.1 64.1 32.5Q62.4 33.0 61.4 32.7Q60.4 32.5 59.9 31.5Q59.5 30.6 60.0 29.9Q60.5 29.2 61.9 28.8Q63.4 28.4 64.2 28.1Q65.1 27.9 65.3 27.7Q65.5 27.6 65.6 27.4Q65.8 27.1 65.8 26.9Q65.8 26.6 66.0 27.0ZM56.4 14.3Q56.4 14.1 57.4 14.4Q58.4 14.7 59.5 15.1Q60.5 15.5 61.6 16.1Q62.7 16.6 63.6 17.2Q64.6 17.8 65.4 18.4Q66.1 19.0 67.0 19.9Q67.9 20.8 68.9 22.0Q69.9 23.2 70.6 23.6Q71.3 24.1 71.6 23.8Q72.0 23.5 72.3 23.1Q72.6 22.6 72.8 22.1Q73.0 21.6 73.0 21.1Q73.1 20.5 73.1 20.0Q73.0 19.5 72.8 18.8Q72.6 18.2 72.4 17.5Q72.1 16.7 72.2 16.7Q72.3 16.7 72.9 17.4Q73.4 18.0 74.2 19.1Q74.9 20.3 75.8 21.8Q76.7 23.4 77.5 25.1Q78.3 26.9 79.0 28.8Q79.7 30.8 80.0 31.8Q80.3 32.8 80.3 32.9Q80.3 33.0 80.0 32.6Q79.8 32.2 79.4 31.4Q78.9 30.5 78.5 29.8Q78.0 29.1 77.5 28.5Q77.1 27.9 76.7 27.6Q76.4 27.3 76.1 27.2Q75.9 27.2 75.4 27.4Q75.0 27.6 74.4 28.0Q73.7 28.4 73.5 28.9Q73.3 29.5 73.5 30.1Q73.8 30.8 74.0 31.6Q74.2 32.5 74.5 33.6Q74.7 34.7 74.9 35.6Q75.0 36.6 75.1 37.4Q75.2 38.2 75.2 39.0Q75.3 39.7 75.2 40.4Q75.2 41.0 75.0 40.6Q74.8 40.1 74.4 38.6Q73.9 37.1 73.5 35.9Q73.1 34.6 72.7 33.6Q72.3 32.6 71.6 31.1Q70.8 29.7 69.8 27.8Q68.7 26.0 67.6 24.4Q66.4 22.7 65.2 21.4Q63.9 20.0 62.9 19.0Q61.9 18.0 61.1 17.4Q60.2 16.7 59.3 16.1Q58.4 15.6 57.4 15.0Q56.4 14.4 56.4 14.3ZM43.7 14.1Q44.3 14.0 44.3 14.1Q44.3 14.1 43.8 14.4Q43.3 14.7 42.4 15.1Q41.5 15.6 40.7 16.1Q39.8 16.6 39.1 17.1Q38.3 17.7 37.6 18.3Q36.9 18.9 36.2 19.5Q35.6 20.1 34.9 20.8Q34.3 21.5 33.6 22.4Q32.9 23.2 32.3 24.1Q31.6 25.0 31.0 25.9Q30.4 26.9 29.8 27.9Q29.3 28.9 28.8 29.9Q28.3 30.9 27.8 32.0Q27.3 33.1 26.8 34.4Q26.4 35.6 26.0 36.8Q25.6 38.1 25.2 39.3Q24.9 40.5 24.7 40.9Q24.6 41.2 24.5 40.7Q24.5 40.2 24.5 39.4Q24.6 38.6 24.7 37.5Q24.8 36.4 25.1 35.1Q25.3 33.9 25.6 32.5Q26.0 31.1 25.9 30.3Q25.7 29.5 25.1 29.2Q24.4 28.9 24.0 28.8Q23.5 28.7 23.3 28.8Q23.1 28.9 22.8 29.1Q22.5 29.4 22.1 29.8Q21.8 30.2 21.3 30.9Q20.9 31.7 20.3 32.8Q19.7 33.9 19.4 34.5Q19.1 35.0 19.1 34.9Q19.1 34.9 19.4 33.9Q19.6 32.9 20.2 30.9Q20.8 28.9 21.4 27.4Q21.9 25.9 22.4 24.9Q22.8 23.9 23.3 23.0Q23.9 22.0 24.4 21.1Q25.0 20.2 25.7 19.2Q26.5 18.2 27.4 17.2Q28.4 16.1 28.6 16.0Q28.9 15.8 28.5 16.5Q28.1 17.3 27.9 17.9Q27.6 18.5 27.5 19.0Q27.3 19.5 27.3 20.0Q27.3 20.6 27.4 21.1Q27.4 21.7 27.6 22.1Q27.7 22.5 27.9 22.7Q28.1 22.9 28.3 23.1Q28.5 23.3 28.8 23.5Q29.0 23.6 29.5 23.3Q30.0 22.9 30.7 22.1Q31.4 21.2 32.2 20.4Q33.1 19.6 34.0 18.8Q34.9 18.1 35.9 17.4Q36.8 16.8 37.7 16.3Q38.6 15.8 39.7 15.4Q40.7 14.9 41.9 14.6Q43.1 14.2 43.7 14.1Z";

export function CanvasFrameIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="butt"
      aria-hidden="true"
      className={className}
    >
      <line x1="3" y1="6.5" x2="21" y2="6.5" />
      <line x1="3" y1="17.5" x2="21" y2="17.5" />
      <line x1="6.5" y1="3" x2="6.5" y2="21" />
      <line x1="17.5" y1="3" x2="17.5" y2="21" />
    </svg>
  );
}

export function ColumbiaTabIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center overflow-hidden shrink-0 text-current ${className ?? "size-4"}`}
    >
      <svg viewBox="0 0 100 100" fill="currentColor" fillRule="evenodd" className="w-full h-full block">
        <path d={COLUMBIA_LOGO_PATH} />
      </svg>
    </span>
  );
}

export function detachedGroupHost(windowId: string, side: WorkspaceDockSide) {
  return `${windowId}:${side}`;
}

export function withoutGroupTab(group: WorkspaceTabGroup, key: string): WorkspaceTabGroup {
  const index = group.tabs.indexOf(key);
  if (index < 0) return group;
  const tabs = group.tabs.filter((tab) => tab !== key);
  return { tabs, active: group.active === key ? tabs[Math.min(index, tabs.length - 1)] : group.active };
}

export function workspaceWindowLabel(popup: Window) {
  return (popup as Window & {
    __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
  }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
}

export function closeWorkspaceWindow(detached: DetachedWorkspace) {
  const popup = detached.window;
  if (popup.closed) return;
  const label = workspaceWindowLabel(popup);
  if (label && /^main-created-\d+$/.test(label)) {
    void invoke("close_workspace_popup", { label }).catch(() => popup.close());
  } else {
    popup.close();
  }
}

export function focusWorkspaceWindow(detached: DetachedWorkspace) {
  const popup = detached.window;
  if (popup.closed) return;
  const label = workspaceWindowLabel(popup);
  if ("__TAURI_INTERNALS__" in window && label && /^main-created-\d+$/.test(label)) {
    void invoke("focus_workspace_popup", { label })
      .then(() => {
        if (!popup.closed) {
          try { popup.focus(); } catch {}
          popup.dispatchEvent(new CustomEvent("pagella-window-focus"));
        }
      })
      .catch(() => {
        if (!popup.closed) {
          try { popup.focus(); } catch {}
        }
      });
  } else {
    try { popup.focus(); } catch {}
    popup.dispatchEvent(new CustomEvent("pagella-window-focus"));
  }
}

export function moveDockHost(host: HTMLElement, container: HTMLElement): boolean {
  if (host.parentElement === container) return false;
  const atomicContainer = container as HTMLElement & {
    moveBefore?: (node: Node, child: Node | null) => void;
  };
  if (
    host.isConnected &&
    host.ownerDocument === container.ownerDocument &&
    typeof atomicContainer.moveBefore === "function"
  ) {
    try {
      atomicContainer.moveBefore(host, null);
      return true;
    } catch {
      // Fall back to standard appendChild if atomic reparenting is rejected.
    }
  }
  container.appendChild(host);
  return true;
}

const SUPPORTS_CONTENT_VISIBILITY =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("content-visibility", "hidden");

// Keep the portal container stable and connected (using atomic moveBefore and a
// content-visibility:hidden parking container for inactive tabs) so moving a
// long tab between panels preserves Chromium LayoutObjects, scroll offsets,
// CodeMirror instances, and plugin DOM hosts.
export function DockedWorkspaceContent({ target, inactiveTarget, children }: {
  target?: HTMLElement | null;
  inactiveTarget?: HTMLElement | null;
  children: ReactNode;
}) {
  const [host] = useState(() => {
    const node = document.createElement("div");
    node.className = "flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden";
    node.dataset.dockHost = "true";
    return node;
  });

  useLayoutEffect(() => {
    const active = Boolean(target);
    const destination = target ?? inactiveTarget ?? null;
    if (!destination) {
      host.remove();
      return;
    }
    const wasInactive = host.classList.contains("dock-host-inactive");
    if (!active) {
      host.classList.add("dock-host-inactive");
      if (!SUPPORTS_CONTENT_VISIBILITY) host.inert = true;
      host.setAttribute("aria-hidden", "true");
    }
    const moved = moveDockHost(host, destination);
    if (active) {
      host.classList.remove("dock-host-inactive");
      if (host.inert) host.inert = false;
      host.removeAttribute("aria-hidden");
      if (moved || wasInactive) {
        host.dispatchEvent(new CustomEvent("md-dock-reparent", { bubbles: false }));
      }
    }
  }, [host, target, inactiveTarget]);

  useLayoutEffect(() => () => {
    host.remove();
  }, [host]);

  return createPortal(children, host);
}

export function WorkspaceDockStrip({ side, externalTarget, tabs, children }: {
  side: string;
  externalTarget: boolean;
  tabs: ReactNode;
  children?: ReactNode;
}) {
  const { setNodeRef, over, active } = useDroppable({ id: `workspace-dock-${side}`, data: { side } });
  const highlighted = externalTarget || (active && over?.data.current?.side === side);
  return (
    <div
      data-workspace-dock={side}
      className="workspace-tab-strip relative flex shrink-0 h-10 items-center gap-1 min-w-0 bg-(--surface-1) pr-1.5 select-none"
    >
      <div ref={setNodeRef} data-dock-tab-area className="relative isolate flex flex-1 min-w-0 h-full items-center">
        {tabs}
        {highlighted && (
          <span
            aria-hidden="true"
            data-dock-highlight
            className="pointer-events-none absolute inset-px z-30 rounded-(--pagella-radius-panel) bg-(--drag-highlight-fill) ring-1 ring-inset ring-(--drag-highlight)"
          />
        )}
      </div>
      {children}
    </div>
  );
}

export function openWorkspaceWindow(label: string, screenX: number, screenY: number) {
  const popup = window.open("", "_blank", `popup,width=760,height=590,left=${Math.round(screenX - 160)},top=${Math.round(screenY - 45)}`);
  if (!popup) return null;
  try {
    const doc = popup.document;
    doc.title = label;
    doc.documentElement.className = document.documentElement.className;
    doc.documentElement.lang = document.documentElement.lang;
    for (const style of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      const copy = style.cloneNode(true);
      if (copy instanceof HTMLLinkElement && style instanceof HTMLLinkElement) copy.href = style.href;
      doc.head.append(copy);
    }
    doc.body.className = "m-0 h-screen overflow-hidden bg-(--surface-0)";
    const root = doc.createElement("div");
    root.className = "flex flex-col h-full min-h-0 bg-(--surface-0)";
    doc.body.replaceChildren(root);
    return { window: popup, root };
  } catch {
    popup.close();
    return null;
  }
}

type DetachedTab = { key: string; label: string; kind: WorkspaceTabIcon; dirty?: boolean };
type TabDragEvent = React.PointerEvent<HTMLButtonElement>;
export type DetachedTabDrag = (key: string, event: TabDragEvent, phase: "start" | "move" | "end" | "cancel") => void;

function DetachedTabGroup({ id, side, tabs, active, focused, choices, highlighted, before, dragging, controls, onMount, onSelect, onAdd, onReturn, onDrag }: {
  id: string;
  side: WorkspaceDockSide;
  tabs: DetachedTab[];
  active?: string;
  focused: boolean;
  choices: DetachedTab[];
  highlighted: boolean;
  before?: string;
  dragging?: string;
  controls?: ReactNode;
  onMount: (id: string, node: HTMLDivElement | null) => void;
  onSelect: (key: string) => void;
  onAdd: (key: string) => void;
  onReturn: (key: string) => void;
  onDrag: DetachedTabDrag;
}) {
  const { t } = useI18n();
  const pointer = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const [showChoices, setShowChoices] = useState(false);
  const bindHost = useCallback((node: HTMLDivElement | null) => onMount(detachedGroupHost(id, side), node), [id, onMount, side]);
  const sideLabel = side === "left" ? t("dock.side.left") : side === "middle" ? t("dock.side.middle") : t("dock.side.right");

  return (
    <div
      data-detached-group={side}
      className="pagella-workspace-panel relative flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden"
      onKeyDown={(event) => {
        if (event.key === "Escape") setShowChoices(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setShowChoices(false);
      }}
    >
      <div className="workspace-tab-strip relative flex h-10 shrink-0 items-center gap-1 bg-(--surface-2) pr-1.5">
        <div
          aria-label={t("dock.panelTabs", { side: sideLabel })}
          role="tablist"
          className="flex flex-1 min-w-0 items-center gap-1 h-full overflow-x-auto no-scrollbar px-2.5"
          onWheel={(event) => { if (event.deltaY) event.currentTarget.scrollLeft += event.deltaY; }}
          onKeyDown={(event) => {
            const current = tabs.findIndex(({ key }) => key === active);
            let next: number;
            switch (event.key) {
              case "ArrowLeft": next = (current + tabs.length - 1) % tabs.length; break;
              case "ArrowRight": next = (current + 1) % tabs.length; break;
              case "Home": next = 0; break;
              case "End": next = tabs.length - 1; break;
              default: return;
            }
            if (!tabs[next]) return;
            event.preventDefault();
            onSelect(tabs[next].key);
            event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
          }}
        >
          {tabs.map(({ key, kind, label, dirty }) => {
            const TabIcon = kind === "editor" ? FileText : kind === "word" ? BookOpen : Puzzle;
            const selected = key === active;
            return (
              <div
                key={key}
                data-detached-tab={key}
                className={`workspace-tab group relative flex h-9 shrink-0 max-w-[min(80%,15rem)] items-center rounded-t-[10px] border border-transparent pl-2.5 pr-1 transition-colors duration-150 ${
                  selected
                    ? "workspace-tab-active text-(--text-primary)"
                    : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
                } ${selected && !focused ? "opacity-80" : ""} ${dragging === key ? "opacity-50" : ""}`}
              >
                {before === key && <span aria-hidden="true" className="absolute -left-0.5 top-1.5 bottom-1.5 w-0.5 rounded-full bg-(--drag-highlight)" />}
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  title={label}
                  onClick={() => {
                    if (!pointer.current?.moved) onSelect(key);
                    pointer.current = null;
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || !event.isPrimary) return;
                    pointer.current = { id: event.pointerId, x: event.screenX, y: event.screenY, moved: false };
                    event.currentTarget.setPointerCapture(event.pointerId);
                    onDrag(key, event, "start");
                  }}
                  onPointerMove={(event) => {
                    const start = pointer.current;
                    if (!start || start.id !== event.pointerId) return;
                    if (!start.moved && Math.hypot(event.screenX - start.x, event.screenY - start.y) < 5) return;
                    start.moved = true;
                    onDrag(key, event, "move");
                  }}
                  onPointerUp={(event) => {
                    if (pointer.current?.id !== event.pointerId) return;
                    onDrag(key, event, pointer.current.moved ? "end" : "cancel");
                  }}
                  onPointerCancel={(event) => {
                    pointer.current = null;
                    onDrag(key, event, "cancel");
                  }}
                  className={`flex h-full min-w-0 items-center gap-1.5 pr-0.5 cursor-grab active:cursor-grabbing touch-none select-none text-left text-[12px] leading-[18px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) rounded-(--pagella-radius-sm) ${selected ? "text-(--text-primary)" : "text-(--text-secondary)"}`}
                >
                  {key.endsWith("columbia:assistant") || label === "Columbia" ? (
                    <ColumbiaTabIcon className="size-4" />
                  ) : key.endsWith("canvas:clipboard") || label === "Canvas" ? (
                    <CanvasFrameIcon className={`size-3.5 shrink-0 ${selected ? "text-(--text-primary)" : "text-(--text-secondary)"}`} />
                  ) : (
                    <TabIcon aria-hidden="true" className={`size-3.5 shrink-0 ${selected ? "text-(--text-primary)" : "text-(--text-secondary)"}`} />
                  )}
                  <span className="truncate">{label}</span>
                </button>
                <button
                  type="button"
                  title={t("dock.returnToMain")}
                  aria-label={t("dock.returnTabAria", { label })}
                  onClick={() => onReturn(key)}
                  className="flex size-5 shrink-0 items-center justify-center rounded-full cursor-pointer text-(--text-secondary) transition-colors hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
                >
                  {dirty && <span className="size-1.5 rounded-full bg-amber-500 group-hover:hidden group-focus-within:hidden" />}
                  <X aria-hidden="true" className={dirty ? "size-3 hidden group-hover:block group-focus-within:block" : "size-3"} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          title={t("dock.addTab")}
          aria-label={t("dock.addTabAria", { side: sideLabel })}
          aria-expanded={showChoices}
          disabled={!choices.length}
          onClick={() => setShowChoices((open) => !open)}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-(--text-secondary) transition-colors hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-40 disabled:cursor-default"
        >
          <Plus aria-hidden="true" className="size-3.5" />
        </button>
        {controls}
        <AnimatePresence initial={false}>
          {showChoices && choices.length > 0 && (
            <motion.div
              key="detached-tab-choices"
              initial={{ opacity: 0, y: -4, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.97 }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              aria-label={t("dock.moveTabToSide", { side: sideLabel })}
              className="absolute right-1 top-full z-40 mt-1 max-h-60 w-52 max-w-[95%] origin-top-right overflow-auto rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) space-y-(--pagella-list-gap) p-1 shadow-lg"
            >
              {choices.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  title={label}
                  onClick={() => {
                    onAdd(key);
                    setShowChoices(false);
                  }}
                  className="block w-full truncate rounded-(--pagella-radius-sm) px-2 py-1.5 text-left text-xs text-(--text-primary) cursor-pointer hover:bg-(--pagella-accent-fill)"
                >
                  {label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div
        ref={bindHost}
        data-detached-content={side}
        onPointerDownCapture={() => { if (active) onSelect(active); }}
        onFocusCapture={() => { if (active) onSelect(active); }}
        className="relative flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden"
      />
      {!tabs.length && (
        <div className="pointer-events-none absolute inset-0 top-10 grid place-items-center text-xs text-(--text-secondary)">
          {t("dock.dropTabsHere")}
        </div>
      )}
      {highlighted && (
        <span
          aria-hidden="true"
          data-dock-highlight
          className="pointer-events-none absolute inset-px z-30 rounded-(--pagella-radius-panel) bg-(--drag-highlight-fill) ring-1 ring-inset ring-(--drag-highlight)"
        />
      )}
    </div>
  );
}

function DetachedDropIndicator({
  preview,
  paneCount,
}: {
  preview?: { kind: "split-right" } | { kind: "pane"; side: WorkspaceDockSide } | null;
  paneCount: number;
}) {
  const indicatorRef = useRef<HTMLDivElement>(null);
  const kind = preview?.kind;
  const side = preview?.kind === "pane" ? preview.side : undefined;

  useLayoutEffect(() => {
    const indicator = indicatorRef.current;
    if (!indicator) return;
    if (!kind) {
      delete indicator.dataset.dropPreview;
      return;
    }
    if (!indicator.dataset.dropPreview) {
      const win = indicator.ownerDocument.defaultView;
      indicator.toggleAttribute("data-moving", Number(win?.getComputedStyle(indicator).opacity ?? 0) > 0);
    }
    const left = kind === "split-right"
      ? paneCount === 2 ? "66.666%" : "50%"
      : paneCount === 3
        ? side === "left" ? "0%" : side === "middle" ? "33.333%" : "66.666%"
        : side === "left" ? "0%" : "50%";
    const width = kind === "split-right"
      ? paneCount === 2 ? "33.333%" : "50%"
      : paneCount === 3 ? "33.333%" : "50%";
    indicator.style.left = left;
    indicator.style.width = width;
    indicator.style.top = "40px";
    indicator.style.height = "calc(100% - 40px)";
    indicator.dataset.dropPreview = kind;
    return () => {
      indicator.setAttribute("data-moving", "");
    };
  }, [kind, side, paneCount]);

  return (
    <div
      ref={indicatorRef}
      aria-hidden="true"
      data-detached-drop-preview={kind}
      className="workspace-drop-preview rounded-(--pagella-radius-panel)"
    />
  );
}

export function DetachedWorkspaceWindow({ id, label, detached, dark, themeMode, colorScheme, items, drop, preview, dragging, onMount, onSelect, onAdd, onReturn, onDrag }: {
  id: string;
  label: string;
  detached: DetachedWorkspaceGroups;
  dark: boolean;
  themeMode?: ThemeMode;
  colorScheme: ColorSchemeId;
  items: Map<string, DetachedTab>;
  drop?: { side: WorkspaceDockSide; before?: string };
  preview?: { kind: "split-right" } | { kind: "pane"; side: WorkspaceDockSide } | null;
  dragging?: string;
  onMount: (id: string, node: HTMLDivElement | null) => void;
  onSelect: (side: WorkspaceDockSide, key: string) => void;
  onAdd: (side: WorkspaceDockSide, key: string) => void;
  onReturn: (key: string) => void;
  onDrag: DetachedTabDrag;
}) {
  const { t, locale } = useI18n();
  const { root, window: popup, middle, right } = detached;
  const [framelessReady, setFramelessReady] = useState(false);
  const paneCount = middle && right ? 3 : right ? 2 : 1;
  useLayoutEffect(() => {
    root.ownerDocument.title = `${label} — Pagella`;
  }, [root, label]);

  useLayoutEffect(() => {
    const doc = root.ownerDocument;
    applyThemeToDocument(doc, normalizeThemeMode(themeMode), colorScheme, dark);
    doc.documentElement.lang = locale;
  }, [root, dark, themeMode, colorScheme, locale]);

  useEffect(() => {
    const doc = root.ownerDocument;
    const disposeScrollbars = installOverlayScrollbars(doc);
    const disposeTooltips = installTooltips(doc);
    return () => {
      disposeTooltips();
      disposeScrollbars();
    };
  }, [root]);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const readCssHex = (token: string): string | undefined => {
      const doc = root.ownerDocument;
      const win = doc.defaultView;
      if (!win) return undefined;
      const probe = doc.createElement("span");
      probe.style.color = `var(${token})`;
      probe.style.display = "none";
      doc.body.appendChild(probe);
      const computed = win.getComputedStyle(probe).color;
      probe.remove();
      const rgb = computed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (!rgb) return undefined;
      const toHex = (value: string) => Math.max(0, Math.min(255, Number(value))).toString(16).padStart(2, "0");
      return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
    };
    let disposed = false;
    let timer: number | undefined;
    let attempts = 0;
    const applyNativeTheme = () => {
      if (disposed || popup.closed) return;
      const label = workspaceWindowLabel(popup);
      if (label && /^main-created-\d+$/.test(label)) {
        void invoke("control_workspace_popup", { label, action: "frameless" })
          .then(() => {
            if (!disposed) setFramelessReady(true);
            void invoke("set_workspace_popup_theme", { label, dark }).catch(() => {});
          })
          .catch(() => {
            if (!disposed) setFramelessReady(false);
            const captionColor = readCssHex("--surface-1");
            const textColor = readCssHex("--text-primary");
            void invoke("set_workspace_popup_theme", { label, dark, captionColor, textColor }).catch(() => {});
          });
      } else if (attempts++ < 20) {
        timer = window.setTimeout(applyNativeTheme, 50);
      }
    };
    applyNativeTheme();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [root, popup, dark, themeMode, colorScheme]);

  const runWindowAction = (action: "minimize" | "toggle_maximize" | "close" | "start_dragging") => {
    const popupLabel = workspaceWindowLabel(popup);
    if ("__TAURI_INTERNALS__" in window && popupLabel && /^main-created-\d+$/.test(popupLabel)) {
      void invoke("control_workspace_popup", { label: popupLabel, action }).catch(() => {
        if (action === "close") popup.close();
      });
    } else if (action === "close") {
      popup.close();
    }
  };

  function renderGroup(side: WorkspaceDockSide, group: WorkspaceTabGroup, controls?: ReactNode) {
    const tabs = group.tabs.flatMap((key) => items.get(key) ?? []);
    return (
      <DetachedTabGroup
        id={id}
        side={side}
        tabs={tabs}
        active={tabs.find(({ key }) => key === group.active)?.key ?? tabs[0]?.key}
        focused={side === detached.focusedSide}
        choices={[...items.values()].filter(({ key }) => !group.tabs.includes(key))}
        highlighted={drop?.side === side && !drop.before}
        before={drop?.side === side ? drop.before : undefined}
        dragging={dragging}
        controls={controls}
        onMount={onMount}
        onSelect={(key) => onSelect(side, key)}
        onAdd={(key) => onAdd(side, key)}
        onReturn={onReturn}
        onDrag={onDrag}
      />
    );
  }

  return createPortal(
    <div className="pagella-shell flex flex-1 flex-col min-w-0 min-h-0 h-full overflow-hidden">
      {framelessReady && (
        <header
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            if ((event.target as HTMLElement).closest("button")) return;
            if (event.detail === 2) runWindowAction("toggle_maximize");
            else runWindowAction("start_dragging");
          }}
          className="pagella-titlebar shrink-0 flex items-center justify-between px-3.5 gap-3 select-none"
        >
          <div className="flex items-center gap-2 min-w-0 pointer-events-none">
            <img
              src={appIconUrl}
              alt="Pagella"
              draggable={false}
              className="w-5 h-5 object-contain shrink-0 invert dark:invert-0"
            />
            <span className="text-[13px] font-semibold tracking-tight text-(--text-primary) truncate">
              {label}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => runWindowAction("minimize")}
              aria-label={t("titleBar.minimize")}
              className="w-7 h-7 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => runWindowAction("toggle_maximize")}
              aria-label={t("titleBar.maximize")}
              className="w-7 h-7 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => runWindowAction("close")}
              aria-label={t("titleBar.close")}
              className="w-7 h-7 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-danger) hover:text-(--pagella-on-danger) transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>
      )}
      <section aria-label={t("dock.detachedWindowAria", { label })} className="relative flex flex-1 min-w-0 min-h-0 overflow-hidden px-[14px] pb-[6px]">
        <div className="relative flex flex-1 min-w-0 min-h-0">
          <WorkspaceSplit
            sideBySide
            panelDivider
            first={renderGroup("left", detached.left)}
            second={middle && right
              ? renderGroup("middle", middle)
              : right && renderGroup("right", right)}
            third={middle && right ? renderGroup("right", right) : undefined}
          />
          <DetachedDropIndicator preview={preview} paneCount={paneCount} />
        </div>
      </section>
    </div>,
    root,
  );
}
