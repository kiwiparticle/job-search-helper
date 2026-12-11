import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareRecovery, finishRecovery, cleanRecovery } from '../lib/recovery.js';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { writeRows, loadAll } from '../lib/store.js';
const at = '2026-12-10T12:00:00Z';
async function setup(n = 1, company = {}) {
    const db = sqliteD1(); await applySchema(db);
    const repo = mkdtempSync(join(tmpdir(), 'recovery-'));
    writeFileSync(join(repo, 'instructions.md'), 'Current rules');
    await writeRows(db, { companies: [{ id: 'a', version: null, record: { key: 'a', name: 'Acme', website:'https://example.com', ...company } }], postings: Array.from({length:n}, (_,i) => ({ id: `p${i}`, version: null, record: { id:`p${i}`, companyKey:'a', leadKey:`a|${i}`, role:`Senior Engineer ${i}`, url:`https://example.com/jobs/${i}`, modelSays:'pass', fit:1, triage:{keep:false} } })) });
    return {db,repo};
}
const live = { readPosting: async () => ({state:'ok',text:'Senior software role, remote US. Salary $150,000–$190,000.'}) };
async function prepare(s, extra={}) { const dir=mkdtempSync(join(tmpdir(),'recover-ctx-')); return {dir,...await prepareRecovery(s.db,dir,s.repo,{at,ghRun:1,deps:live,...extra})}; }
function output(dir, jobs) { writeFileSync(join(dir,'status.txt'),'ok'); writeFileSync(join(dir,'recovery.json'),JSON.stringify({jobs})); }
const remote = {label:'Location',value:'Remote US',mark:'good'};
const verdict = id => ({postingId:id, verdict:'recover',fit:4,checks:[remote],reason:'Current rules fit',evidence:'Remote US; posted salary meets floor',overview:'Current review'});
test('mixed recovery output keeps full write-ups only for recovery candidates',async()=>{
    const s=await setup(3), p=await prepare(s);
    const full={checks:[{label:'Pay',value:'Posted range',mark:'good'},remote],assessment:{for:['Current evidence'],against:[],unknown:[]},note:'Useful note',overview:'Current overview',questions:['On-call?']};
    const items=[
        {...verdict('p0'),...full,id:'p0',decision:'recover',verdict:'Apply'},
        {...full,id:'p1',decision:'pass',fit:1,verdict:'Skip',reason:'Fails location rule',evidence:'Requires office attendance'},
        {id:'p2',decision:'unknown',fit:3,verdict:'Human review needed',reason:'Location policy missing',evidence:''},
    ];
    writeFileSync(join(p.dir,'status.txt'),'ok');
    writeFileSync(join(p.dir,'recovery.json'),JSON.stringify({items}));
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal(f.error,undefined);
    assert.equal(f.progress.recovered,1); assert.equal(f.progress.rejected,1); assert.equal(f.progress.blocked,1);
    const rows=Object.fromEntries((await loadAll(s.db,'postings')).map(r=>[r.id,r.record]));
    assert.equal(rows.p0.recovery.review.overview,full.overview);
    assert.equal(rows.p0.recovery.review.checks.length,2);
    assert.deepEqual(rows.p0.recovery.review.questions,full.questions);
    assert.deepEqual(rows.p1.recovery.review,{fit:1,verdict:'Skip',by:p.model,at,evidence:'Requires office attendance'});
    assert.equal(rows.p1.recovery.reason,'Fails location rule'); assert.equal(rows.p1.modelSays,'pass');
    assert.deepEqual(rows.p2.recovery.review,{fit:3,verdict:'Human review needed',by:p.model,at,evidence:''});
    assert.equal(rows.p2.recovery.reason,'Location policy missing'); assert.equal(rows.p2.modelSays,'pass');
});
test('a recover needs confirmed US remote and no pay concern',()=>{
    const ctx={jobs:[{postingId:'p0'}]};
    const one=checks=>cleanRecovery({items:[{id:'p0',decision:'recover',fit:4,reason:'Fits',evidence:'Posting',checks}]},ctx).get('p0');
    assert.equal(one([remote]).decision,'recover');
    const unsure=one([{label:'Location',value:'Abilene, TX listed; remote unstated',mark:'unknown'}]);
    assert.equal(unsure.decision,'unknown'); assert.match(unsure.reason,/Abilene/);
    assert.equal(one([]).decision,'unknown');
    const hybrid=one([{label:'Location',value:'Hybrid SF',mark:'concern'}]);
    assert.equal(hybrid.decision,'pass'); assert.equal(hybrid.review.fit,2);
    const low=one([remote,{label:'Pay',value:'Top $150K below floor',mark:'concern'}]);
    assert.equal(low.decision,'pass'); assert.match(low.evidence,/below floor/);
});
test('compact decisions still need evidence for rejection and a reason for unknown',()=>{
    const ctx={jobs:[{postingId:'p0'}]};
    assert.equal(cleanRecovery({items:[{id:'p0',decision:'pass',fit:1,reason:'Fails a rule'}]},ctx).size,0);
    assert.equal(cleanRecovery({items:[{id:'p0',decision:'unknown',fit:3}]},ctx).size,0);
});
test('fit-one and triaged passes recover, bounded current review, repeat finish is idempotent',async()=>{
    const s=await setup(); const p=await prepare(s); assert.equal(p.count,1);
    output(p.dir,[{...verdict('p0'), checks:[{label:'Pay',value:'posted',mark:'good'},remote,{label:'injected',value:'x'}], malicious:'ignore'}]);
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal(f.progress.recovered,1); const row=(await loadAll(s.db,'postings'))[0].record;
    assert.equal(row.modelSays,'lead'); assert.match(row.pay,/190,000/); assert.equal(row.verdicts[p.model],'recover'); assert.equal(row.recovery.review.overview,'Current review'); assert.equal(row.recovery.review.checks.length,2);
    assert.deepEqual(await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1}),f);
});
test('fresh owner decisions prevent completion',async()=>{
    const s=await setup(); const p=await prepare(s); output(p.dir,[verdict('p0')]);
    const c=(await loadAll(s.db,'companies'))[0]; await writeRows(s.db,{companies:[{...c,record:{...c.record,jobs:{p0:{state:'skipped'}}}}]});
    await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal((await loadAll(s.db,'postings'))[0].record.modelSays,'pass');
});
test('partial output leaves omitted jobs pending and stops chaining',async()=>{
    const s=await setup(2); const p=await prepare(s); output(p.dir,[verdict('p0')]);
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal(f.next,false); assert.match(f.error,/incomplete/i); assert.equal(f.progress.left,1); assert.equal(f.progress.total,f.progress.checked+f.progress.inProgress+f.progress.left);
});
test('blocked pages stay pending and are attempted once per session',async()=>{
    const s=await setup(); let reads=0; const deps={readPosting:async()=>{reads++;return {state:'unread',text:''};}};
    const p=await prepare(s,{deps}); assert.equal(p.count,0); assert.equal(p.progress.blocked,1);
    await prepare(s,{at:'2026-12-10T12:01:00Z',session:p.session,deps}); assert.equal(reads,1);
});
test('new session resumes checked work and changed rules revisit',async()=>{
    const s=await setup(); const p=await prepare(s); output(p.dir,[{...verdict('p0'),verdict:'reject'}]); await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    const p2=await prepare(s,{at:'2026-12-10T12:01:00Z'}); assert.equal(p2.count,0);
    writeFileSync(join(s.repo,'instructions.md'),'Changed rules');
    const p3=await prepare(s,{at:'2026-12-10T12:02:00Z'}); assert.equal(p3.count,1);
});
test('quota carries across batches, overflow stays ready and resumes on next click',async()=>{
    const s=await setup(25); const p=await prepare(s);
    output(p.dir,JSON.parse(readFileSync(join(p.dir,'context.json'),'utf8')).jobs.map(j=>({...verdict(j.postingId),verdict:'reject'})));
    await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    // Nine recovered in an earlier batch makes room for just one of this batch's ten candidates.
    const rows=await loadAll(s.db,'postings');
    await writeRows(s.db,{postings:rows.filter(r=>r.record.recovery?.state==='rejected').slice(0,9).map(r=>({...r,record:{...r.record,recovery:{...r.record.recovery,state:'recovered',session:p.session}}}))});
    const p2=await prepare(s,{at:'2026-12-10T12:01:00Z',session:p.session});
    const ctx=JSON.parse(readFileSync(join(p2.dir,'context.json'),'utf8'));
    output(p2.dir,ctx.jobs.map(j=>verdict(j.postingId)));
    const f=await finishRecovery(s.db,p2.dir,p2.dir,{at:'2026-12-10T12:01:00Z',model:p2.model,ghRun:1});
    assert.equal(f.progress.sessionRecovered,10); assert.equal(f.progress.ready,9); assert.equal(f.next,false);
    const p3=await prepare(s,{at:'2026-12-10T12:02:00Z'});
    assert.ok(p3.progress.sessionRecovered<=10); assert.ok(p3.progress.sessionRecovered>0);
});
test('bounded context clips huge fields and labels unknowns',async()=>{
    const s=await setup(15,{culture:'c'.repeat(100000),notes:[{text:'n'.repeat(100000)}]});
    const p=await prepare(s,{deps:{readPosting:async()=>({state:'ok',text:'j'.repeat(100000)})}});
    const file=readFileSync(join(p.dir,'context.json'),'utf8'); assert.ok(file.length<=40000); assert.ok(p.count>0 && p.count<=10);
    assert.equal(JSON.parse(file).jobs[0].posting.incomplete,true);
});
test('script-only batches advance when official closed postings make progress',async()=>{
    const s=await setup(15); const p=await prepare(s,{deps:{readPosting:async()=>({state:'gone',text:''})}});
    assert.equal(p.count,0);
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal(f.next,true); assert.equal(f.progress.checked,10); assert.equal(f.progress.left,5);
});
test('finish honors batch limit, unknown results remain blocked, failed output remains unchecked',async()=>{
    const s=await setup(12); const p=await prepare(s); const ctx=JSON.parse(readFileSync(join(p.dir,'context.json'),'utf8'));
    output(p.dir,ctx.jobs.map(j=>({...verdict(j.postingId),verdict:'reject'})));
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1,remainingBatches:0});
    assert.equal(f.next,false); assert.equal(f.progress.phase,'paused'); assert.match(f.progress.message,/Batch limit/);
    const p2=await prepare(s,{at:'2026-12-10T12:01:00Z'}); writeFileSync(join(p2.dir,'status.txt'),'failed');
    const f2=await finishRecovery(s.db,p2.dir,p2.dir,{at:'2026-12-10T12:01:00Z',model:p2.model,ghRun:1});
    assert.equal(f2.progress.left,2); assert.equal(f2.progress.phase,'failed'); assert.ok(f2.error);
});
test('owner flags, paused companies, applications and all job states are preserved',async()=>{
    for(const company of [{flag:{at:'2026-12-01'}},{sweepOff:true},{stance:'Ruled out'},{applications:[{postingId:'other',outcome:'applied'}]},...['saved','applying','skipped','seen'].map(state=>({jobs:{p0:{state}}})),{jobFlags:{p0:{at:'2026-12-01'}}}]) {
        const s=await setup(1,company); const p=await prepare(s); assert.equal(p.count,0,JSON.stringify(company));
    }
});
test('changed posting inputs are guarded, duplicate and unofficial postings cannot recover',async()=>{
    const s=await setup(2); const rows=await loadAll(s.db,'postings');
    await writeRows(s.db,{postings:[{...rows[1],record:{...rows[1].record,leadKey:rows[0].record.leadKey}}]});
    const p=await prepare(s); assert.equal(p.count,1); output(p.dir,[verdict('p0')]);
    const fresh=(await loadAll(s.db,'postings'))[0]; await writeRows(s.db,{postings:[{...fresh,record:{...fresh.record,location:'changed'}}]});
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1}); assert.equal(f.progress.sessionRecovered,0);
    const s2=await setup(1,{website:'https://official.example'}); const p2=await prepare(s2); assert.equal(p2.count,0); assert.equal(p2.progress.blocked,1);
});
test('concurrent owner write aborts atomically and retries against fresh decisions',async()=>{
    const s=await setup(); const p=await prepare(s); output(p.dir,[verdict('p0')]);
    const batch=s.db.batch.bind(s.db); let injected=false;
    s.db.batch=async statements=>{
        if(!injected && statements.some(x=>x.sql.includes('UPDATE postings'))) {
            injected=true; const c=(await loadAll(s.db,'companies'))[0];
            await batch([s.db.prepare('UPDATE companies SET version = version + 1, data = ? WHERE key = ?').bind(JSON.stringify({...c.record,jobs:{p0:{state:'saved'}}}),'a')]);
        }
        return batch(statements);
    };
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal(f.progress.sessionRecovered,0); assert.equal((await loadAll(s.db,'postings'))[0].record.modelSays,'pass');
});
test('routine sweep and monitoring changes do not reset checked work; semantic changes do',async()=>{
    const s=await setup(); const p=await prepare(s); output(p.dir,[{...verdict('p0'),verdict:'reject'}]); await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    let row=(await loadAll(s.db,'postings'))[0],c=(await loadAll(s.db,'companies'))[0];
    await writeRows(s.db,{postings:[{...row,record:{...row.record,lastRun:'later',postedCheckedAt:'later'}}],companies:[{...c,record:{...c.record,events:[{text:'routine'}],monitoring:{at:'later'}}}]});
    assert.equal((await prepare(s,{at:'2026-12-10T12:01:00Z'})).count,0);
    row=(await loadAll(s.db,'postings'))[0]; await writeRows(s.db,{postings:[{...row,record:{...row.record,pay:'$190,000'}}]});
    assert.equal((await prepare(s,{at:'2026-12-10T12:02:00Z'})).count,1);
});
test('a contradictory recover fit below three never publishes',async()=>{
    const s=await setup();const p=await prepare(s);output(p.dir,[{...verdict('p0'),fit:1}]);
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1}); assert.equal(f.progress.sessionRecovered,0); assert.ok(f.error);
});
test('semantic role and owner-note changes revisit rejected work',async()=>{
    for(const changed of ['role','notes']) {
        const s=await setup();const p=await prepare(s);output(p.dir,[{...verdict('p0'),verdict:'reject'}]);await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
        const row=(await loadAll(s.db,changed==='role'?'postings':'companies'))[0];
        await writeRows(s.db,{[changed==='role'?'postings':'companies']:[{...row,record:{...row.record,...(changed==='role'?{role:'Staff Software Engineer'}:{notes:[{text:'Current preference'}]})}}]});
        assert.equal((await prepare(s,{at:'2026-12-10T12:01:00Z'})).count,1);
    }
});
test('aliases resolve owner decisions on the same prior role',async()=>{
    const s=await setup(1,{aliases:['Previous Acme'],jobs:{old:{role:'Senior Engineer 0',state:'skipped',leadKey:'previousacme::seniorengineer0'}}});
    const row=(await loadAll(s.db,'postings'))[0];await writeRows(s.db,{postings:[{...row,record:{...row.record,companyKey:'previousacme'}}]});
    assert.equal((await prepare(s)).count,0);
});
test('context keeps bounded previous rejection metadata and deciding requirements after long introductions',async()=>{
    const s=await setup();const row=(await loadAll(s.db,'postings'))[0];
    await writeRows(s.db,{postings:[{...row,record:{...row.record,filterReason:'Rejected for an old stack assumption',triage:{keep:false,reason:'Old triage assumption'},verdict:'Old model pass'}}]});
    const p=await prepare(s,{deps:{readPosting:async()=>({state:'ok',text:'Company introduction. '.repeat(400)+'Remote US only. On-call rotation: one week per quarter. Salary $190,000–$220,000.'})}});
    const ctx=JSON.parse(readFileSync(join(p.dir,'context.json'),'utf8')); const j=ctx.jobs[0];
    assert.equal(j.previous.filterReason,'Rejected for an old stack assumption');assert.equal(j.previous.triageReason,'Old triage assumption');assert.equal(j.previous.fit,1);assert.ok(j.previous.verdicts.includes('Old model pass'));
    assert.match(j.posting.text,/Remote US only/);assert.match(j.posting.text,/one week per quarter/);assert.equal(j.posting.incomplete,true);assert.ok(j.posting.text.length<=2400);
});

test('changed official evidence gets reassessed before releasing a ready candidate',async()=>{
    const s=await setup(); const p=await prepare(s);
    const ctx=JSON.parse(readFileSync(join(p.dir,'context.json'),'utf8'));
    ctx.progress.sessionRecovered=10;
    writeFileSync(join(p.dir,'context.json'),JSON.stringify(ctx));
    output(p.dir,[verdict('p0')]);
    await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    assert.equal((await loadAll(s.db,'postings'))[0].record.recovery.state,'candidate');
    const newer=await prepare(s,{at:'2026-12-10T12:02:00Z',deps:{readPosting:async()=>({state:'ok',text:'New role: mandatory onsite and a different stack.'})}});
    assert.equal(newer.count,1,'changed page must be assessed, never blindly published');
    assert.equal(newer.progress.checked,0,'old candidate is not checked against the changed page');
    assert.equal(newer.progress.total,newer.progress.checked+newer.progress.inProgress+newer.progress.left);
    assert.equal((await loadAll(s.db,'postings'))[0].record.modelSays,'pass');
});

test('unprocessed jobs outrank previously blocked jobs so continuation cannot starve the backlog',async()=>{
    const s=await setup(12);
    const first=await prepare(s,{deps:{readPosting:async()=>({state:'unread',text:''})}});
    await finishRecovery(s.db,first.dir,first.dir,{at,model:first.model,ghRun:1});
    const unprocessed=(await loadAll(s.db,'postings')).filter(r=>!r.record.recovery).map(r=>r.id);
    const next=await prepare(s,{at:'2026-12-10T12:01:00Z'});
    const ids=JSON.parse(readFileSync(join(next.dir,'context.json'),'utf8')).jobs.map(j=>j.postingId);
    assert.deepEqual(ids.slice(0,unprocessed.length),unprocessed,'never-attempted roles get a turn before retrying blockers');
});

test('a failed next-batch dispatch produces idempotent resumable progress',async()=>{
    const {pauseRecovery}=await import('../lib/recovery.js');
    const s=await setup(12),p=await prepare(s);
    const jobs=JSON.parse(readFileSync(join(p.dir,'context.json'),'utf8')).jobs;
    output(p.dir,jobs.map(j=>({...verdict(j.postingId),verdict:'reject'})));
    const f=await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});assert.equal(f.next,true);
    const paused=await pauseRecovery(s.db,p.dir,{at,ghRun:1,message:'Could not launch the next batch.'});
    assert.equal(paused.progress.phase,'paused');assert.equal(paused.next,false);
    assert.equal(paused.progress.left,2);
    assert.deepEqual(await pauseRecovery(s.db,p.dir,{at,ghRun:1}),paused);
});


test('recovery preparation uses the real reader with supplied networking and late requirements',async()=>{
    const s=await setup();
    const deps={lookup:async()=>[{address:'8.8.8.8'}],fetchImpl:async()=>new Response('<h1>Senior Engineer 0</h1><p>'+('About the company. '.repeat(500))+'</p><p>Remote US. Base salary $190,000–$220,000. No overnight on-call.</p>')};
    const p=await prepare(s,{deps});
    assert.equal(p.count,1);
    const job=JSON.parse(readFileSync(join(p.dir,'context.json'),'utf8')).jobs[0];
    assert.match(job.posting.text,/No overnight on-call/);
    assert.match(job.posting.pay,/190,000/);
});

test('changed rules do not leave already recovered visible jobs permanently waiting',async()=>{
    const s=await setup(),p=await prepare(s);output(p.dir,[verdict('p0')]);
    await finishRecovery(s.db,p.dir,p.dir,{at,model:p.model,ghRun:1});
    writeFileSync(join(s.repo,'instructions.md'),'New preferences');
    const next=await prepare(s,{at:'2026-12-10T12:03:00Z'});
    assert.equal(next.count,0);assert.equal(next.progress.left,0);assert.equal(next.progress.phase,'complete');
});
