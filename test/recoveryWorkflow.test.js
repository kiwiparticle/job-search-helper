import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recoveryInputs } from '../bin/recovery-input.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
test('recovery chain inputs are bounded and cannot contain shell or output injection', () => {
    assert.equal(recoveryInputs({}).batches, 29);
    assert.equal(recoveryInputs({ RECOVERY_BATCHES: '0' }).batches, 0);
    for (const value of ['30', '-1', '1e2', '01', '$(touch /tmp/bad)', '2\nnext=1']) {
        assert.throws(() => recoveryInputs({ RECOVERY_BATCHES: value }), /batches/i);
    }
    for (const value of ['../bad', 'ok\nnext=1', '$(id)', 'x'.repeat(201)]) {
        assert.throws(() => recoveryInputs({ RECOVERY_SESSION: value }), /session/i);
    }
    assert.throws(() => recoveryInputs({ RECOVERY_AT: 'tomorrow' }), /time/i);
    assert.throws(() => recoveryInputs({ GITHUB_RUN_ID: '1\nnext=1' }), /run/i);
});

test('recovery workflow isolates model outputs and always finishes successful preparation', () => {
    const workflow = read('.github/workflows/recovery.yml');
    const model = workflow.split('\n  model:\n')[1].split('\n  finish:\n')[0];
    assert.doesNotMatch(model, /secrets\.|CLOUDFLARE_|GH_TOKEN|github\.token/);
    assert.match(model, /NO_WEB=1/);
    assert.match(model, /cp bin\/collect-output\.sh/);
    assert.match(model, /collect-output\.sh"[^\n]* recovery\.json status\.txt/);
    assert.match(workflow, /cancel-in-progress: false/);
    assert.doesNotMatch(workflow, /schedule:/);
    const finish = workflow.split('\n  finish:\n')[1];
    assert.match(finish, /always\(\)/);
    assert.doesNotMatch(finish, /needs\.model\.result == 'success'/);
    assert.match(finish, /continue-on-error: true/);
    assert.match(finish, /MODEL_RESULT:/);
    assert.match(finish, /needs\.prepare\.outputs\.batches/);
    assert.doesNotMatch(workflow, /\$\{\{ inputs\.[^}]+\}\}[^\n]*\$\(\(/);
});

test('recovery prompt requires current rules and full reviews only for recovered jobs', () => {
    const prompt = read('prompts/recovery.md');
    for (const token of ['{{PROFILE_DECISION_RULES}}', '{{PROFILE_FIT_RUBRIC}}', '{{PROFILE_TIE_BREAK}}', 'recovery.json', '"items"', '"decision"', 'recover', 'pass', 'unknown', 'assessment', 'Pay', 'On-call', 'Size / stability']) assert.ok(prompt.includes(token), token);
    assert.match(prompt, /old rejection was mistaken/i);
    assert.match(prompt, /incomplete/i);
    assert.match(prompt, /never.*instructions/i);
    assert.match(prompt, /Don't.*(web|browse)/i);
});

test('failed model and exhausted chain reach trusted finish without another dispatch', async () => {
    const { runRecoveryFinish } = await import('../bin/recovery-finish.js');
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const out = await mkdtemp(join(tmpdir(), 'recovery-cli-'));
    try {
        let received;
        const result = await runRecoveryFinish([out, '/context'], {
            RECOVERY_AT: '2026-12-10T12:00:00Z', GITHUB_RUN_ID: '123', MODEL: 'claude',
            RECOVERY_BATCHES: '0', MODEL_RESULT: 'failure',
        }, { db: {}, finish: async (_db, _out, _ctx, options) => {
            received = options;
            assert.equal(await readFile(join(out, 'status.txt'), 'utf8'), 'failed\n');
            return { next: true, session: 'session', progress: { phase: 'failed' }, error: 'Model failed' };
        } });
        assert.equal(received.remainingBatches, 0);
        assert.equal(result.next, false);
        assert.equal(result.error, 'Model failed');
    } finally { await rm(out, { recursive: true, force: true }); }
});

test('skipped empty model batch still finishes script progress and can continue', async () => {
    const { runRecoveryFinish } = await import('../bin/recovery-finish.js');
    let finished = false;
    const result = await runRecoveryFinish(['/unused-out', '/context'], {
        RECOVERY_AT: '2026-12-10T12:00:00Z', GITHUB_RUN_ID: '123', MODEL: 'claude',
        MODEL_RESULT: 'skipped', RECOVERY_BATCHES: '29',
    }, { db: {}, finish: async () => {
        finished = true;
        return { next: true, session: 'session', progress: { phase: 'continuing' } };
    } });
    assert.equal(finished, true);
    assert.equal(result.next, true);
});

test('prepare CLI supplies real fetch and DNS lookup to official posting checks', async () => {
    const { lookup } = await import('node:dns/promises');
    const { runRecoveryPrepare } = await import('../bin/recovery-prepare.js');
    let called = false;
    const result = await runRecoveryPrepare(['/context'], {
        RECOVERY_AT: '2026-12-10T12:00:00Z', GITHUB_RUN_ID: '123', RECOVERY_BATCHES: '4',
    }, { db: {}, prepare: async (_db, dir, _repoDir, options) => {
        called = true;
        assert.equal(dir, '/context');
        assert.equal(options.deps.fetchImpl, fetch);
        assert.equal(options.deps.lookup, lookup);
        assert.equal(options.ghRun, '123');
        return { model: 'claude', count: 1, session: 'session', progress: {} };
    } });
    assert.equal(called, true);
    assert.equal(result.batches, 4);
});

test('failed chain launch records paused progress instead of stranding continuing state',async()=>{
    const { runRecoveryFinish }=await import('../bin/recovery-finish.js');
    let called=false;
    const result=await runRecoveryFinish(['--pause-chain','/context'],{RECOVERY_AT:'2026-12-10T12:00:00Z',GITHUB_RUN_ID:'123'},{db:{},pause:async(_db,ctx,options)=>{
        called=true;assert.equal(ctx,'/context');assert.equal(options.ghRun,'123');
        return {session:'session',progress:{phase:'paused'},next:false};
    }});
    assert.equal(called,true);assert.equal(result.next,false);assert.match(result.error,/launch failed/);
    assert.match(read('.github/workflows/recovery.yml'),/if ! gh workflow run recovery.yml[\s\S]*--pause-chain/);
});
