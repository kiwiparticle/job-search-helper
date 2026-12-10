import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRecoveryStatus } from '../functions/lib/recoveryStatus.js';
import { handleAction } from '../functions/lib/handlers.js';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { writeRows } from '../lib/store.js';

test('recovery trigger dispatches only the dedicated workflow', async () => {
    const calls=[];
    const response=await handleAction({type:'run',workflow:'recovery'},{gh:{dispatch:async (...args)=>calls.push(args)}});
    assert.equal(response.status,202);
    assert.deepEqual(calls,[['recovery.yml',{}]]);
});

test('progress reads the latest snapshot, including an empty installation', async () => {
    const db=sqliteD1();await applySchema(db);
    assert.deepEqual(await (await handleRecoveryStatus({db})).json(),{progress:null});
    const recovery={phase:'reviewing',session:'S',rules:'R',total:100,checked:30,inProgress:10,left:60,recovered:2,sessionRecovered:2,rejected:28,ready:0,blocked:0,batch:4,updatedAt:'2026-12-10T16:00:00Z'};
    for(const suffix of ['0-prepare','1-finish'])await writeRows(db,{finishedRun:{run:`recovery:2026-12-10T16:00:00Z:1:${suffix}`,at:recovery.updatedAt,result:{recovery:{...recovery,phase:suffix==='1-finish'?'paused':'reviewing'}}}});
    assert.equal((await (await handleRecoveryStatus({db})).json()).progress.phase,'paused');
});

test('cancelled batches are shown as resumable, never indefinitely reviewing', async () => {
    const db=sqliteD1();await applySchema(db);
    const recovery={phase:'reviewing',ghRun:12,total:100,checked:30,inProgress:10,left:60,updatedAt:'2026-12-10T16:00:00Z'};
    await writeRows(db,{finishedRun:{run:'recovery:2026-12-10T16:00:00Z:12:0-prepare',at:recovery.updatedAt,result:{recovery}}});
    await db.prepare('INSERT INTO gh_runs (id, active, seen, updated, data) VALUES (?, ?, ?, ?, ?)').bind(12,0,recovery.updatedAt,recovery.updatedAt,JSON.stringify({status:'completed',conclusion:'cancelled'})).run();
    const p=(await (await handleRecoveryStatus({db})).json()).progress;
    assert.equal(p.phase,'paused');assert.equal(p.inProgress,0);assert.equal(p.left,70);
});

test('failed continuation is resumable without a webhook installation',async()=>{
    const db=sqliteD1();await applySchema(db);
    const recovery={phase:'continuing',ghRun:12,total:100,checked:40,inProgress:0,left:60,updatedAt:'2026-12-10T16:00:00Z'};
    await writeRows(db,{finishedRun:{run:'recovery:2026-12-10T16:00:00Z:12:1-finish',at:recovery.updatedAt,result:{recovery}}});
    const response=await handleRecoveryStatus({db,gh:{listRecentRuns:async()=>[{id:12,status:'completed',conclusion:'failure'}]}});
    const p=(await response.json()).progress;
    assert.equal(p.phase,'paused');assert.equal(p.left,60);assert.equal(p.inProgress,0);
});
