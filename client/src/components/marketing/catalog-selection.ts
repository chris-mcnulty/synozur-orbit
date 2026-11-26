import { changeTopics, matchesTopics } from "@shared/catalog";

export function toggleSelectedId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
}

export function selectionForContext(ids: string[], previousContext: string, nextContext: string): string[] {
  return previousContext === nextContext ? ids : [];
}

export function matchesTopicFilter(assetTopics: string[] | undefined, selectedTopics: string[], match: "any" | "all"): boolean {
  return matchesTopics({ topics: assetTopics }, selectedTopics, match);
}

export function mergeTopicDimensions(
  current: { topics?: string[]; seasons?: string[]; locations?: string[] } | null | undefined,
  add: string[],
  remove: string[],
) {
  return changeTopics(current ?? null, add, remove);
}
