// Shared by trusted preparation, Settings validation and the browser.
export const SEARCH_DEFAULTS = Object.freeze({ maxQueries: 20, maxCandidates: 20, sourcesPerRun: 3, verticalsPerRun: 1 });
export const SEARCH_LIMITS = Object.freeze({ maxQueries: 100, maxCandidates: 40, sourcesPerRun: 20, verticalsPerRun: 10 });
export function normalizeSearchSettings(raw) {
    return Object.fromEntries(Object.entries(SEARCH_DEFAULTS).map(([key, fallback]) => [key,
        Number.isInteger(raw?.[key]) && raw[key] >= 1 && raw[key] <= SEARCH_LIMITS[key] ? raw[key] : fallback]));
}
