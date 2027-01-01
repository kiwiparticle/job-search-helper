// Which run report holds a job's write-up. Browser-safe (no node: imports): the job page and Re-check both ask this.

// Board sweeps stamp postings with a run id but write no report.
export const isSweepRun = (run) => Boolean(run?.includes('-sweep-'));

// The posting's search runs, newest first. A sweep can rewrite lastRun, so those are left out.
export const reviewRuns = (posting) => [...new Set([posting?.lastRun, ...(posting?.runs ?? []).toReversed(), posting?.firstRun])]
    .filter((r) => r && !isSweepRun(r));

const roleKey = (key) => String(key ?? '').split('::')[1];

// A passed job sits under nearMisses. The report keeps the company key from the day of the run, so after a rename
// only the same link and role still match.
export const findLead = (report, posting) => {
    const all = [...(report?.leads ?? []), ...(report?.nearMisses ?? [])];
    return all.find((l) => l.key === posting?.leadKey)
        ?? all.find((l) => l.url && l.url === posting?.url && roleKey(l.key) && roleKey(l.key) === roleKey(posting.leadKey));
};

// A near miss often gets only a verdict, a line and short checks.
export const isFullWriteUp = (lead) => Boolean(lead?.overview
    || Object.values(lead?.opinions ?? { claude: lead?.claude, codex: lead?.codex }).some((o) => o?.assessment));

// The newest full write-up, else the newest short one. `load` gives a run's report, or null when it has none.
// `newest` is the newest run's report.
export async function findWriteUp(posting, load) {
    let short = null, newest = null;
    for (const [i, run] of reviewRuns(posting).entries()) {
        const report = await load(run);
        if (i === 0) newest = report;
        const lead = findLead(report, posting);
        if (isFullWriteUp(lead)) return { lead, run, newest };
        if (lead) short ??= { lead, run };
    }
    return { lead: null, run: null, ...short, newest };
}
