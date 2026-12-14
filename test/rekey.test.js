import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rekeyPlan } from '../lib/rekey.js';
import { fnv1a } from '../lib/postingId.js';

const co = (id, name, extra = {}) => ({ id, version: 3, record: { key: id, name, jobs: {}, applications: [], ...extra } });
const post = (id, companyKey, leadKey) => ({ id, version: 2, record: { id, companyKey, leadKey, role: 'SWE' } });

test('moves a company, its job states and its postings to the new key', () => {
    const oldId = `key:${fnv1a('tamarack::swe')}`, newId = `key:${fnv1a('tamaracksoftware::swe')}`;
    const companies = [co('tamarack', 'Tamarack Software', {
        jobs: { [oldId]: { state: 'saved', leadKey: 'tamarack::swe' }, 'greenhouse:1': { state: 'skipped', leadKey: 'tamarack::staff' } },
        applications: [{ id: 'mig:tamarack:1', leadKey: 'tamarack::swe', postingId: oldId }],
    }), co('acme', 'Acme, Inc.')];
    const postings = [post(oldId, 'tamarack', 'tamarack::swe'), post('greenhouse:1', 'tamarack', 'tamarack::staff'), post('greenhouse:2', 'acme', 'acme::swe')];
    const [g, ...rest] = rekeyPlan(companies, postings);
    assert.equal(rest.length, 0);
    assert.deepEqual([g.from, g.to, g.clash], ['tamarack', 'tamaracksoftware', '']);
    const rec = g.companies[1].record;
    assert.deepEqual([g.companies[0].record, rec.key], [null, 'tamaracksoftware']);
    assert.deepEqual(Object.keys(rec.jobs).sort(), ['greenhouse:1', newId].sort());
    assert.equal(rec.jobs[newId].leadKey, 'tamaracksoftware::swe');
    assert.deepEqual(rec.applications[0], { id: 'mig:tamarack:1', leadKey: 'tamaracksoftware::swe', postingId: newId });
    assert.deepEqual(g.postings.map((p) => [p.id, p.version, p.record?.leadKey ?? null]), [
        [oldId, 2, null],
        [newId, null, 'tamaracksoftware::swe'],
        ['greenhouse:1', 2, 'tamaracksoftware::staff'],
    ]);
    assert.equal(g.postings[1].record.id, newId);
});

test('a taken key is a clash, not a write', () => {
    const [g] = rekeyPlan([co('cai', 'CAI Technologies'), co('caitechnologies', 'CAI Technologies')], []);
    assert.match(g.clash, /caitechnologies is taken/);
});
