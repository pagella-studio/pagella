export interface SavedDockGroup {
  tabs: string[];
  active?: string;
  weight: number;
}

export interface DockGroup extends SavedDockGroup {
  id: string;
}

export const EMPTY_DOCK_GROUP: DockGroup = { id: "main", tabs: [], weight: 1 };

export function readDockLayout(value: unknown): SavedDockGroup[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((group) => {
    if (!Array.isArray(group?.tabs)) return [];
    const tabs = group.tabs.filter((tab: unknown): tab is string => typeof tab === "string" && tab.length > 0);
    if (!tabs.length) return [];
    return [{
      tabs,
      active: tabs.includes(group.active) ? group.active : undefined,
      weight: Number.isFinite(group.weight) && group.weight > 0 ? group.weight : 1,
    }];
  });
}

function keepNonEmptyGroups(groups: DockGroup[]): DockGroup[] {
  if (groups.length === 1) {
    return groups[0].weight === 1 ? groups : [{ ...groups[0], weight: 1 }];
  }
  const remaining = groups.filter((group) => group.tabs.length > 0);
  if (!remaining.length) {
    return [{ ...EMPTY_DOCK_GROUP, id: groups[0]?.id ?? EMPTY_DOCK_GROUP.id }];
  }
  if (remaining.length === 1 && remaining[0].weight !== 1) {
    return [{ ...remaining[0], weight: 1 }];
  }
  // CSS leaves unused space when the sum of flex-grow factors is below one.
  // Normalize only undersized layouts, preserving pixel weights from divider drags.
  const total = remaining.reduce((sum, group) => sum + group.weight, 0);
  if (total > 0 && total < 1 - 1e-12) {
    return remaining.map(group => ({ ...group, weight: group.weight / total }));
  }
  return remaining;
}

export function reconcileDockGroups(groups: DockGroup[], available: readonly string[], focusedId: string): DockGroup[] {
  const unplaced = new Set(available);
  const filtered = keepNonEmptyGroups(groups.map((group) => {
    const tabs = group.tabs.filter((tab) => unplaced.delete(tab));
    return tabs.length === group.tabs.length ? group : {
      ...group,
      tabs,
      active: group.active && tabs.includes(group.active) ? group.active : undefined,
    };
  }));
  if (unplaced.size) {
    const target = filtered.find((group) => group.id === focusedId) ?? filtered[0];
    return filtered.map((group) => group === target ? { ...group, tabs: [...group.tabs, ...unplaced] } : group);
  }
  return filtered.length === groups.length && filtered.every((group, index) => group === groups[index])
    ? groups : filtered;
}

export function moveDockTab(groups: DockGroup[], key: string, targetId: string, options?: { before?: string; newId?: string }): DockGroup[] {
  const target = groups.find((group) => group.id === targetId);
  if (!target || options?.before === key || (options?.newId && target.tabs.length === 1 && target.tabs[0] === key)) {
    return groups;
  }
  const updated = groups.flatMap((group) => {
    const tabs = group.tabs.filter((tab) => tab !== key);
    const active = group.active === key ? undefined : group.active;
    if (group !== target) {
      return [tabs.length === group.tabs.length ? group : { ...group, tabs, active }];
    }
    if (options?.newId) {
      const weight = group.weight / 2;
      return [{ ...group, tabs, active, weight }, { id: options.newId, tabs: [key], active: key, weight }];
    }
    const before = options?.before ? tabs.indexOf(options.before) : -1;
    tabs.splice(before < 0 ? tabs.length : before, 0, key);
    return [{ ...group, tabs, active: key }];
  });
  return keepNonEmptyGroups(updated);
}

export function resizeDockPair(widths: readonly number[], index: number, delta: number, minimum: number): number[] {
  const next = [...widths];
  const total = widths[index] + widths[index + 1];
  const left = Math.max(minimum, Math.min(total - minimum, widths[index] + delta));
  next[index] = left;
  next[index + 1] = total - left;
  return next;
}
