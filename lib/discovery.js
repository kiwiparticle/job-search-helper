import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeSearchSettings } from './searchSettings.js';
export { SEARCH_DEFAULTS, normalizeSearchSettings } from './searchSettings.js';

const text = (value, cap = 160) => typeof value === 'string' ? value.trim().slice(0, cap) : '';
// Room for a 600-character note from each of several models.
const CONTINUATION_CAP = 4000;
// One model finishing an assignment says nothing about what the others left, so every unfinished note is kept.
function leftovers(reports) {
    const left = (Array.isArray(reports) ? reports : []).slice(0, 20).filter(r => r && r.status !== 'completed' && text(r.continuation, 600));
    return text(left.map(r => `${left.length > 1 ? `${text(r.model)}: ` : ''}${text(r.continuation, 600)}`).join('\n'), CONTINUATION_CAP);
}
export const DISCOVERY_WORKFLOWS = ['daily', 'culture', 'vertical'];
// Cap both files and history traversal. No model output is executed or used as a path.
export function readDiscoveryJson(path, fallback = null) {
    try { return statSync(path).size <= 1024 * 1024 ? JSON.parse(readFileSync(path, 'utf8')) : fallback; } catch { return fallback; }
}
export function discoveryHistory(repoDir, workflow, self = '') {
    let dirs;
    try { dirs = readdirSync(join(repoDir, 'runs')).filter(n => /^\d{4}-\d{2}-\d{2}-(daily|culture|vertical)(-\d{6})?$/.test(n) && n !== self).sort().reverse().slice(0, 100); } catch { return []; }
    const latest = new Map();
    for (const dir of dirs) {
        const ctx = readDiscoveryJson(join(repoDir, 'runs', dir, 'context.json'));
        if (ctx?.workflow !== workflow || !Array.isArray(ctx.discovery?.assignments)) continue;
        const coverage = readDiscoveryJson(join(repoDir, 'runs', dir, 'report.json'))?.discovery?.coverage;
        for (const a of ctx.discovery.assignments.slice(0, 100)) {
            if (typeof a?.id !== 'string' || latest.has(a.id)) continue;
            const row = Array.isArray(coverage) ? coverage.find(c => c?.id === a.id) : null;
            const status = ['completed', 'partial'].includes(row?.status) ? row.status : 'unfinished';
            // Reports saved before leftovers were merged hold them only in `reports`.
            const continuation = leftovers(row?.reports) || text(row?.continuation ?? (status === 'completed' ? '' : a.continuation), CONTINUATION_CAP);
            latest.set(a.id, { id: text(a.id, 200), name: text(a.name), kind: text(a.kind), status, continuation, run: dir });
        }
    }
    return [...latest.values()];
}

// The daily Niche boards task's default list, for an owner whose data/feeds.json names none.
const DEFAULT_AI_BOARDS = [
    { name: 'EdSurge Jobs', url: 'https://jobsboard.edsurge.com' },
    { name: 'edtech.com jobs', url: 'https://www.edtech.com/jobs' },
    { name: 'edtechjobs.io', url: 'https://edtechjobs.io' },
];
const MAX_AI_BOARDS = 20;

// Owner-listed boards go into a prompt: web links with a name only, a bounded list. Null when it isn't a list.
export function cleanAiBoards(list) {
    if (!Array.isArray(list)) return null;
    return list.filter((b) => b && typeof b === 'object' && text(b.name, 80) && /^https?:\/\/[^\s]+$/i.test(String(b.url ?? '')))
        .slice(0, MAX_AI_BOARDS).map((b) => ({ name: text(b.name, 80), url: String(b.url).slice(0, 300) }));
}

export function prepareDiscovery({ workflow, settings, sources = [], topic = '', history = [], aiBoards = null }) {
    if (!DISCOVERY_WORKFLOWS.includes(workflow)) return null;
    const budget = normalizeSearchSettings(settings);
    const task = (kind, name, how) => ({ id: `${kind}:${name}`, kind, name, how });
    let tasks = workflow === 'daily' ? [
        task('source', 'Niche boards', `Inspect these boards for relevant remote roles: ${(cleanAiBoards(aiBoards)?.length ? cleanAiBoards(aiBoards) : DEFAULT_AI_BOARDS).map((b) => `${b.name} (${b.url})`).join('; ')}.`),
        task('roles', 'Broad role discovery', 'Search broad role and stack terms; vary earlier queries.'),
        task('graphics', 'Graphics and creative tools', 'Search graphics, visualization and creative software employers and roles.'),
        task('ats', 'ATS discovery', 'Search public ATS domains for relevant roles and new employers.'),
    ] : workflow === 'culture' ? sources.slice(0, 100).map(s => task('source', text(s.name), text(s.how, 600)))
        : topic.split(';').map(n => n.trim()).filter(Boolean).slice(0, 100).map(n => task('vertical', text(n), 'Search this assigned vertical for relevant employers and roles.'));
    tasks = [...new Map(tasks.filter(a => a.name).map(a => [a.id, a])).values()];
    const previous = new Map(history.map(h => [h.id, h]));
    tasks = tasks.map((a, i) => ({ ...a, i, previous: previous.get(a.id) }));
    tasks.sort((a, b) => {
        if (workflow === 'daily' && (a.name === 'Niche boards' || b.name === 'Niche boards')) return a.name === 'Niche boards' ? -1 : 1;
        const unfinished = t => t.previous?.status === 'partial' ? 0 : t.previous?.status === 'unfinished' ? 1 : t.previous?.status === 'completed' ? 3 : 2;
        return unfinished(a) - unfinished(b) || a.i - b.i;
    });
    const limit = workflow === 'culture' ? budget.sourcesPerRun : workflow === 'vertical' ? budget.verticalsPerRun : tasks.length;
    const selected = tasks.slice(0, Math.min(limit, budget.maxQueries));
    const assignments = selected.map((a, i) => ({ id: a.id, kind: a.kind, name: a.name, how: a.how,
        maxQueries: Math.floor(budget.maxQueries / selected.length) + (i < budget.maxQueries % selected.length ? 1 : 0),
        ...(a.previous?.continuation ? { continuation: a.previous.continuation } : {}),
    }));
    return { assignments, budget, deferred: tasks.length - assignments.length, enforcement: 'Model instructions; query counts and completion are model-reported, not tool-enforced caps.' };
}

export function collectDiscovery(plan, outputs) {
    if (!Array.isArray(plan?.assignments)) return null;
    const coverage = plan.assignments.slice(0, 100).map(a => {
        const reports = [];
        for (const [model, output] of Object.entries(outputs)) {
            if (output.status !== 'ok' || !Array.isArray(output.coverage)) continue;
            const row = output.coverage.slice(0, 200).find(r => r && (r.assignment === a.id || r.id === a.id || (a.kind === 'source' && r.source === a.name)));
            if (!row) continue;
            reports.push({ model, status: ['completed', 'partial'].includes(row.status) ? row.status : 'unfinished',
                continuation: text(row.continuation, 600),
                ...(Number.isInteger(row.queries) && row.queries >= 0 ? { queries: Math.min(row.queries, 10000) } : {}),
                ...(Number.isInteger(row.candidates) && row.candidates >= 0 ? { candidates: Math.min(row.candidates, 10000) } : {}),
                evidence: text(row.evidence, 600), provenance: 'model-reported',
                budgetExceeded: row.queries > a.maxQueries || row.candidates > plan.budget.maxCandidates });
        }
        const status = reports.some(r => r.status === 'completed') ? 'completed' : reports.some(r => r.status === 'partial') ? 'partial' : 'unfinished';
        const continuation = leftovers(reports) || (status === 'completed' ? '' : text(a.continuation, CONTINUATION_CAP));
        return { id: a.id, name: a.name, kind: a.kind, status, ...(continuation ? { continuation } : {}), reports, provenance: 'model-reported' };
    });
    return { ...plan, coverage, counts: Object.fromEntries(['completed', 'partial', 'unfinished'].map(s => [s, coverage.filter(c => c.status === s).length])) };
}

export function discoveryMarkdown(d) {
    if (!d) return '';
    return `\n## Discovery coverage\n${d.counts.completed} completed, ${d.counts.partial} partial, ${d.counts.unfinished} unfinished; ${d.deferred} deferred. Model-reported, within an instructed budget of ${d.budget.maxQueries} queries and ${d.budget.maxCandidates} candidates per searcher.\n${d.coverage.map(c => `- ${c.name}: ${c.status}${c.continuation ? `. Next: ${c.continuation.replace(/\n/g, ' ')}` : ''}`).join('\n')}\n`;
}
