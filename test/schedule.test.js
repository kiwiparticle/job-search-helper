import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanSchedule, dueAt, dueSince, dispatchOf } from '../lib/schedule.js';

test('dueAt matches day and hour in UTC', () => {
    const s = { tracked: { days: null, hours: [10] }, daily: { days: [1, 3, 5], hours: [11] } };
    assert.deepEqual(dueAt(s, new Date('2026-11-23T10:05Z')), ['tracked']);
    assert.deepEqual(dueAt(s, new Date('2026-11-23T11:05Z')), ['daily']);
    assert.deepEqual(dueAt(s, new Date('2026-11-24T11:05Z')), []);
});

test('cleanSchedule drops unknown ids and bad entries', () => {
    const sweep = { days: null, hours: [4, 16] };
    assert.deepEqual(cleanSchedule({ bogus: { days: null, hours: [1] }, sweep, tune: 'x' }), { sweep });
    assert.deepEqual(cleanSchedule(null), {});
    assert.deepEqual(cleanSchedule({ sweep: { days: [9], hours: [4] }, tune: { days: null, hours: [25] } }), {});
    assert.deepEqual(cleanSchedule({ triage: { days: null, hours: [4] } }), {});
});

test('dispatchOf maps ids to workflow files', () => {
    assert.deepEqual(dispatchOf('culture'), { file: 'search.yml', inputs: { workflow: 'culture' }, title: 'search culture' });
    assert.deepEqual(dispatchOf('resolve'), { file: 'resolve-links.yml', inputs: {} });
    assert.deepEqual(dispatchOf('check-postings'), { file: 'check-postings.yml', inputs: {} });
});

test('schedule-tick fails loudly on a schedule file that does not parse, stays quiet when it is missing', () => {
    const tick = new URL('../bin/schedule-tick.js', import.meta.url).pathname;
    const d = mkdtempSync(join(tmpdir(), 'tick-'));
    const bad = join(d, 'schedule.json');
    writeFileSync(bad, '{ "tracked": ');
    const run = (file) => spawnSync('node', [tick], { encoding: 'utf8', env: { ...process.env, SCHEDULE_FILE: file } });
    const r = run(bad);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /schedule\.json does not parse/);
    const none = run(join(d, 'missing.json'));
    assert.equal(none.status, 0);
    assert.match(none.stdout, /nothing due/);
});

test('dueSince catches up a dropped slot within the window unless a run already started', () => {
    const s = { tracked: { days: null, hours: [10] }, sweep: { days: null, hours: [4, 16] } };
    const none = () => false;
    assert.deepEqual(dueSince(s, new Date('2026-11-24T12:05Z'), 6, none), ['tracked']);
    assert.deepEqual(dueSince(s, new Date('2026-11-24T17:05Z'), 6, none), ['sweep']);
    assert.deepEqual(dueSince(s, new Date('2026-11-24T12:05Z'), 6, (id, slot) => slot.toISOString() === '2026-11-24T10:00:00.000Z'), []);
    assert.deepEqual(dueSince(s, new Date('2026-11-24T17:05Z'), 6, (id) => id === 'sweep'), []);
    assert.deepEqual(dueSince(s, new Date('2026-11-24T23:05Z'), 6, none), []);
});

test('the Preferred vertical schedule dispatches a vertical run over the Preferred group', () => {
    assert.deepEqual(dispatchOf('vertical-preferred'), { file: 'search.yml', inputs: { workflow: 'vertical', topic: '@Preferred' }, title: 'search vertical (preferred)' });
    const e = { days: [2, 4, 6], hours: [11] };
    assert.deepEqual(cleanSchedule({ 'vertical-preferred': e }), { 'vertical-preferred': e });
});

// gh is a stub on PATH: `run list` prints RUNS, `workflow run` is logged.
function tick(runs, { schedule = { vertical: { days: null, hours: [10] }, 'vertical-preferred': { days: null, hours: [10] } }, at = '2026-12-18T12:05:00Z', list = 'printf %s "$RUNS"' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'tick-'));
    const log = join(dir, 'log');
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\nif [ "$1" = run ]; then ${list}; else echo "$*" >> "$LOG"; fi\n`);
    chmodSync(join(dir, 'gh'), 0o755);
    writeFileSync(join(dir, 'schedule.json'), JSON.stringify(schedule));
    const r = spawnSync(process.execPath, [new URL('../bin/schedule-tick.js', import.meta.url).pathname], { encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOG: log, RUNS: JSON.stringify(runs), SCHEDULE_FILE: join(dir, 'schedule.json'), TICK_AT: at } });
    assert.equal(r.status, 0, r.stderr);
    return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
}
const TOP = 'workflow run search.yml -f workflow=vertical';
const PREFERRED = `${TOP} -f topic=@Preferred`;
const ran = (name, createdAt = '2026-12-18T10:06:00Z') => ({ name, createdAt });
for (const [name, runs, want] of [
    ['nothing ran: both start', [], [TOP, PREFERRED]],
    ['the Preferred run counts only for itself', [ran('search vertical (preferred)')], [TOP]],
    ['a picked vertical counts for neither', [ran('search vertical (Fintech)')], [TOP, PREFERRED]],
    ['a run from before the slot does not count', [ran('search vertical', '2026-12-18T09:59:00Z')], [TOP, PREFERRED]],
    ['both ran: nothing starts', [ran('search vertical'), ran('search vertical (preferred)')], []],
]) test(`schedule-tick: ${name}`, () => assert.deepEqual(tick(runs), want));

test('schedule-tick: TICK_AT decides, so a 10:05 tick that runs late starts the 10:00 run and not the 11:00 one', () => {
    const schedule = { tracked: { days: null, hours: [10] }, daily: { days: null, hours: [11] } };
    // The 11:00 slot of the day before is inside the 24-hour look-back, so it is listed as run.
    assert.deepEqual(tick([ran('search daily', '2026-12-17T11:01:00Z')], { schedule, at: '2026-12-18T10:05:00Z' }), ['workflow run search.yml -f workflow=tracked']);
});

test('schedule-tick: starts nothing when GitHub can\'t say what ran', () => {
    assert.deepEqual(tick([], { list: 'exit 1' }), []);
});
