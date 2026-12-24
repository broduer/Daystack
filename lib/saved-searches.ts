import { z } from "zod";
import { searchFiltersFromQuery, searchFiltersToQuery, type SearchFilters } from "./search";

export const SAVED_SEARCHES_STORAGE_KEY = "daystack:saved-searches:v1";
export const MAX_SAVED_SEARCHES = 20;

export interface SavedSearch {
  id: string;
  name: string;
  /** Canonical query string, the same format used in the Search URL. */
  query: string;
  createdAt: string;
}

export const savedSearchSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(40),
  query: z.string(),
  createdAt: z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
    message: "Invalid date",
  }),
});

function normalizeQuery(query: string): string {
  return searchFiltersToQuery(searchFiltersFromQuery(query));
}

function cleanList(list: SavedSearch[]): SavedSearch[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const result: SavedSearch[] = [];
  for (const entry of list) {
    const name = entry.name.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name) continue;
    const id = entry.id;
    const nameKey = name.toLowerCase();
    if (seenIds.has(id) || seenNames.has(nameKey)) continue;
    seenIds.add(id);
    seenNames.add(nameKey);
    result.push({ ...entry, name, query: normalizeQuery(entry.query) });
    if (result.length >= MAX_SAVED_SEARCHES) break;
  }
  return result;
}

export function parseSavedSearches(raw: string | null): SavedSearch[] {
  if (!raw) return [];
  try {
    const parsed = z
      .union([
        z.object({ version: z.literal(1), searches: z.array(savedSearchSchema) }),
        z.array(savedSearchSchema),
      ])
      .safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    const list = Array.isArray(parsed.data) ? parsed.data : parsed.data.searches;
    return cleanList(list);
  } catch {
    return [];
  }
}

export function serializeSavedSearches(searches: SavedSearch[]): string {
  return JSON.stringify({ version: 1, searches: cleanList(searches) });
}

export function savedSearchFilters(saved: Pick<SavedSearch, "query">): SearchFilters {
  return searchFiltersFromQuery(saved.query);
}

export function makeSavedSearch(
  name: string,
  filters: SearchFilters,
  now: Date = new Date(),
  id?: string,
): SavedSearch {
  const cleanName = name.replace(/\s+/g, " ").trim().slice(0, 40);
  return {
    id: id ?? `saved-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    query: searchFiltersToQuery(filters),
    createdAt: now.toISOString(),
  };
}

/** Adds a saved search, replacing any entry with the same id or the same name (ignoring case). */
export function upsertSavedSearch(searches: SavedSearch[], next: SavedSearch): SavedSearch[] {
  const nameKey = next.name.toLowerCase();
  const rest = searches.filter(
    (entry) => entry.id !== next.id && entry.name.toLowerCase() !== nameKey,
  );
  return cleanList([next, ...rest]);
}

export function deleteSavedSearch(searches: SavedSearch[], id: string): SavedSearch[] {
  return searches.filter((entry) => entry.id !== id);
}

/** Updates saved searches from another tab's storage event, ignoring unrelated keys. */
export function savedSearchesFromStorageEvent(
  key: string | null,
  newValue: string | null,
  current: SavedSearch[],
): SavedSearch[] {
  if (key !== SAVED_SEARCHES_STORAGE_KEY) return current;
  return parseSavedSearches(newValue);
}
