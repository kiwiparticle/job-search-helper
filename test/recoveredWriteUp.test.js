import test from 'node:test';
import assert from 'node:assert/strict';
import { recoveredWriteUp } from '../lib/recoveredWriteUp.js';
const p={leadKey:'acme::job',role:'Programmer/Analyst III',url:'https://example.com/job',recovery:{state:'recovered',review:{by:'claude',at:'2026-12-10T16:00:00Z',fit:4,verdict:'Human review needed',note:'The title describes web product work.',checks:[{label:'Posting',mark:'good',value:'Live'}],questions:['On-call?']}}};
test('new recovery write-up supersedes the old rejection and retains evidence',()=>{
 const out=recoveredWriteUp(p,{finishedAt:'2026-12-01T10:00:00Z'});
 assert.equal(out.opinions.claude.verdict,'Human review needed');
 assert.equal(out.opinions.claude.checks[0].value,'Live');
 assert.deepEqual(out.questions,['On-call?']);
});
test('a later full assessment supersedes recovery and malformed metadata is ignored',()=>{
 assert.equal(recoveredWriteUp(p,{finishedAt:'2026-12-11T10:00:00Z'}),null);
 assert.equal(recoveredWriteUp({}),null);
});
