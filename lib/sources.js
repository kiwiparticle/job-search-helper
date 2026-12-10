import { join } from 'node:path';
import { discoveryHistory, readDiscoveryJson } from './discovery.js';

// A culture run covers this many sources; the least recently checked go first.
export const SOURCES_PER_RUN = 3;
const readJson = readDiscoveryJson;

// Past culture reports say which sources were checked (model-reported). Never-checked sources come first.
export function pickSources(repoDir, n = SOURCES_PER_RUN, self = '') {
    const sources = readJson(join(repoDir, 'data/sources.json'), []).filter((s) => s?.name);
    const last = new Map();
    const history = discoveryHistory(repoDir, 'culture', self);
    const unfinished = new Set(history.filter(h => h.status !== 'completed').map(h => h.name));
    for (const { run, workflow, finishedAt } of readJson(join(repoDir, 'runs/index.json'), []).slice(0, 100)) {
        if (workflow !== 'culture' || run === self || !/^[a-zA-Z0-9-]+$/.test(run)) continue;
        for (const name of readJson(join(repoDir, 'runs', run, 'report.json'), {}).sourcesChecked ?? []) {
            if ((last.get(name) ?? '') < finishedAt) last.set(name, finishedAt);
        }
    }
    return sources
        .map((s) => ({ ...s, lastChecked: last.get(s.name)?.slice(0, 10) ?? '' }))
        .sort((a, b) => Number(unfinished.has(b.name)) - Number(unfinished.has(a.name)) || a.lastChecked.localeCompare(b.lastChecked) || a.name.localeCompare(b.name))
        .slice(0, n);
}

// Each model's coverage.json lists `{ source, status }`. Only assigned, completed sources count; partial work remains due.
export function checkedSources(outputs, assigned) {
    const names = new Set(assigned.map((s) => s.name));
    const done = outputs.flatMap((o) => (o.status && o.status !== 'ok' ? [] : o.coverage ?? []).filter((r) => names.has(r?.source) && r.status === 'completed').map((r) => r.source));
    return [...new Set(done)];
}
