import { dueTargets, tracked } from './monitoring.js';
import { knownBoard } from './boardSweep.js';
import { postingsOf } from './tags.js';

// Display the same due-state used by tracked runs; model-reported checks stay labeled separately.
export function monitoringStatuses(companies, postings, now) {
    const due = new Set(dueTargets(companies, postings, now).map(t => t.key));
    const of = postingsOf(postings);
    return new Map(companies.map(c => {
        const mine = of(c);
        if (c.stance === 'Ruled out' || c.sweepOff) return [c.key, { text: c.sweepOff ? 'Paused' : 'Ruled out', needsAttention: false }];
        if (!tracked(c, mine) && !c.flag) return [c.key, { text: 'Not tracked', needsAttention: false }];
        if (!knownBoard(c, mine) && !c.careersUrl && !c.jobsUrl) return [c.key, { text: 'Missing board link', needsAttention: true }];
        const m = c.monitoring ?? {};
        const at = m.lastBoardVerifiedAt || m.lastBoardReportedAt;
        const evidence = at ? `${m.lastBoardVerifiedAt ? 'Verified' : 'Reported'} ${at.slice(0, 10)}` : 'No recorded check';
        if (c.stance === 'Dormant' && !c.flag) return [c.key, { text: `Monthly · ${evidence}`, needsAttention: false }];
        return [c.key, { text: `${due.has(c.key) ? 'Due · ' : ''}${evidence}`, needsAttention: due.has(c.key) || !at }];
    }));
}
