import test from 'node:test';
import assert from 'node:assert/strict';
import { monitoringStatuses } from '../lib/monitoringStatus.js';

test('monitoring gaps distinguish missing boards, due checks, recent evidence and monthly dormant checks', () => {
    const companies = [
        { name: 'Missing', key: 'm', stance: 'Watching' },
        { name: 'Due', key: 'd', stance: 'Watching', jobsUrl: 'https://jobs.lever.co/d', monitoring: { lastBoardVerifiedAt: '2026-11-01' } },
        { name: 'Checked', key: 'c', stance: 'Watching', jobsUrl: 'https://jobs.lever.co/c', monitoring: { lastBoardVerifiedAt: '2026-12-09' } },
        { name: 'Dormant', key: 'x', stance: 'Dormant', jobsUrl: 'https://jobs.lever.co/x' },
        { name: 'Paused', key: 'p', stance: 'Watching', sweepOff: true },
    ];
    const out = monitoringStatuses(companies, [], '2026-12-10T12:00:00Z');
    assert.equal(out.get('m').needsAttention, true);
    assert.match(out.get('m').text, /Missing board/);
    assert.equal(out.get('d').needsAttention, true);
    assert.match(out.get('d').text, /Due/);
    assert.equal(out.get('c').needsAttention, false);
    assert.match(out.get('c').text, /Verified/);
    assert.match(out.get('x').text, /Monthly/);
    assert.match(out.get('p').text, /Paused/);
});
