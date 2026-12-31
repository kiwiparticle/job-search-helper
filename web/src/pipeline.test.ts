import { expect, test } from 'vitest';
import type { Application } from './model';
import { kitStatus, needsFollowUp, noReply } from './pipeline';

const app = (a: Partial<Application> = {}): Application => ({ id: 'a1', role: 'R', appliedOn: '2026-11-14', outcome: 'applied', ...a });
const today = '2026-11-21';

test('needsFollowUp: 7 days since applying with no next step', () => {
    expect(needsFollowUp(app(), today)).toBe(true);
    expect(needsFollowUp(app({ appliedOn: '2026-11-19' }), today)).toBe(false);
});

test('needsFollowUp: a next-step date wins over the age', () => {
    expect(needsFollowUp(app({ stageOn: '2026-11-01', next: { text: 'Call', on: '2026-11-24' } }), today)).toBe(false);
    expect(needsFollowUp(app({ appliedOn: '2026-11-20', next: { text: 'Call', on: '2026-11-21' } }), today)).toBe(true);
});

test('a follow-up restarts the week; two unanswered ones ask No response, until the stage moves', () => {
    expect(needsFollowUp(app({ appliedOn: '2026-11-01', followUps: ['2026-11-15'] }), today)).toBe(false);
    expect(needsFollowUp(app({ appliedOn: '2026-11-01', followUps: ['2026-11-14'] }), today)).toBe(true);
    const two = { appliedOn: '2026-10-20', followUps: ['2026-11-01', '2026-11-10'] };
    expect(noReply(app({ ...two, followUps: ['2026-11-01'] }), today)).toBe(false);
    expect(noReply(app(two), today)).toBe(true);
    expect(noReply(app({ ...two, stage: 'screening', stageOn: '2026-11-12' }), today)).toBe(false);
    expect(noReply(app({ ...two, next: { text: 'Call', on: '2026-11-20' } }), today)).toBe(false);
});

test('needsFollowUp: never for a closed application', () => {
    expect(needsFollowUp(app({ outcome: 'rejected' }), today)).toBe(false);
});

const kits = [{ name: 'acme-senior', meta: { postingId: 'p1' } }];
const run = { workflow: 'kit', title: 'kit Acme | Senior Engineer', status: 'in_progress' };
test('kitStatus: an active kit run is drafting, and wins over an older kit', () => {
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', [], [run])).toEqual({ state: 'drafting' });
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', kits, [run])).toEqual({ state: 'drafting' });
});
test('kitStatus: a run for a longer role title does not match', () => {
    expect(kitStatus('Acme', 'Senior Engineer', 'p2', [], [{ ...run, title: 'kit Acme | Senior Engineer II' }])).toEqual({ state: 'missing' });
});
test('kitStatus: no run or kit yet reads drafting for 3 minutes after the start, then missing', () => {
    const now = Date.parse('2026-11-23T10:00:00Z');
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', [], [], { kitStartedAt: '2026-11-23T09:58:00Z', now })).toEqual({ state: 'drafting' });
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', [], [], { kitStartedAt: '2026-11-23T09:56:00Z', now })).toEqual({ state: 'missing' });
});
test('kitStatus: the newest finished kit run failed with no kit: failed, with its link; a success or a kit wins', () => {
    const done = (conclusion: string, id: number) => ({ id, workflow: 'kit', title: 'kit Acme | Senior Engineer', status: 'completed', conclusion, createdAt: '', updatedAt: '', url: `u${id}` });
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', [], [], { finished: [done('failure', 2), done('success', 1)] })).toEqual({ state: 'failed', url: 'u2' });
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', [], [], { finished: [done('success', 2), done('failure', 1)] })).toEqual({ state: 'missing' });
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', kits, [], { finished: [done('failure', 2)] })).toEqual({ state: 'ready', kit: 'acme-senior' });
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', [], [run], { finished: [done('failure', 2)] })).toEqual({ state: 'drafting' });
});
test('kitStatus: a kit for the posting is ready; nothing is missing', () => {
    expect(kitStatus('Acme', 'Senior Engineer', 'p1', kits, [])).toEqual({ state: 'ready', kit: 'acme-senior' });
    expect(kitStatus('Acme', 'Senior Engineer', 'p2', kits, [{ ...run, title: 'kit Other | Senior Engineer' }])).toEqual({ state: 'missing' });
});
