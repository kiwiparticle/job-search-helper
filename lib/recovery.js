// Recovery never changes company decisions. Frozen inputs are checked again before every write.
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import { createHash } from 'node:crypto';
import { loadAll, writeRows, finishedResult } from './store.js';
import { loadModels, resolveRoute } from './models.js';
import { companyOf, activeApplication, jobEntry, applicationFor, squash } from './tags.js';
import { boardId, jobUrlKey } from './postingId.js';
import { readPosting } from './postingCheck.js';
import { knownBoard } from './boardSweep.js';
import { findPay } from './findPay.js';
import { cleanChecks } from './checks.js';
import { cleanAssessment } from './assessment.js';
import { notesOf } from './notes.js';

export const RECOVERY_BATCH = 10;
export const RECOVERY_CONTEXT_CHARS = 50000;
export const EXCERPT_CHARS = 3500;
const text = (v, n = 500) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const read = p => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
export const recoveryRules = repo => hash(['instructions.md', 'data/profile.json', 'data/sweep-filter.json'].map(f => read(join(repo, f))));
const fields = (record, keys) => keys.map(key=>[key,record[key] ?? null]);
// Only evidence and identity invalidate completed work; routine sweep/read stamps do not.
const signature = (p, c) => hash([
    fields(p,['id','companyKey','leadKey','role','url','pay','payEstimate','location','overview','assessment','posted','goneAt','modelSays','fit','filteredBy','filterReason','triage']),
    fields(c,['key','name','aliases','website','careersUrl','jobsUrl','domain','culture','fingerprint','size','stability','verdict','facts','note','notes','jobNotes']),
]);
const freshness = (p,c) => {const {recovery,...posting}=p;return hash([posting,c]);};
const safeCompany = c => c && c.stance !== 'Ruled out' && !c.sweepOff && !activeApplication(c);
const safe = (c, p) => safeCompany(c) && !jobEntry(c, p) && !applicationFor(c, p) && !c.flag && !c.jobFlags?.[p.id]
    && !Object.values(c.jobFlags ?? {}).some(f => f.leadKey && f.leadKey === p.leadKey)
    && ![...Object.values(c.jobs ?? {}),...Object.values(c.jobFlags ?? {}),...(c.applications ?? [])].some(e=>e.role && squash(e.role)===squash(p.role));
const eligible = p => p.modelSays === 'pass' || p.filteredBy != null || p.triage?.keep === false || p.recovery;
const identities = p => [p.leadKey && `role:${p.leadKey}`, boardId(p.url), jobUrlKey(p.url) && `url:${jobUrlKey(p.url)}`, `id:${p.id}`].filter(Boolean);
const official = (p,c) => {
    if (boardId(p.url) && !new URL(p.url).searchParams.has('gh_jid')) return true;
    try { const host=new URL(p.url).hostname.replace(/^www\./,'');
        return ['website','careersUrl','jobsUrl'].some(k=>{try {const h=new URL(c[k]).hostname.replace(/^www\./,'');return host===h || host.endsWith('.'+h);}catch{return false;}});
    } catch {return false;}
};
// Keep deciding clauses beyond long introductions, without implying omitted text was checked.
export function recoveryExcerpt(value) {
    const full=String(value ?? '');
    if(full.length<=EXCERPT_CHARS) return full;
    const windows=[[0,1100],[Math.max(1100,full.length-350),full.length]];
    const keywords=/remote|on[ -]?call|salary|compensation|pay range|eligib|residen|authorized|requirement|must (?:be|have)|hybrid|office|weekend/gi;
    let budget=2000;
    for(const m of full.matchAll(keywords)) {
        if(m.index<1100 || windows.some(([a,b])=>m.index>=a&&m.index<b)) continue;
        const start=Math.max(1100,m.index-100),end=Math.min(full.length,start+Math.min(300,budget));
        windows.push([start,end]);budget-=end-start;if(budget<=0)break;
    }
    windows.sort((a,b)=>a[0]-b[0]);
    return windows.map(([a,b])=>full.slice(a,b)).join('\n[omitted text; unknown]\n').slice(0,EXCERPT_CHARS);
}
const runKey = (at, ghRun, phase) => `recovery:${at}:${ghRun ?? ''}:${phase}`;
const matching = (p, c, rules) => p.recovery?.rules === rules && p.recovery?.input === signature(p, c);
const terminal = new Set(['rejected', 'closed', 'candidate', 'recovered']);

function scope(companies, postings) {
    // A duplicate of an owner-decided job or an existing lead cannot slip back into New.
    const protectedIds = new Set(postings.filter(p => !safe(companyOf(companies, p), p) || (p.modelSays === 'lead' && p.recovery?.state !== 'recovered')).flatMap(identities));
    const seen = new Set();
    return postings.filter(p => {
        const c = companyOf(companies, p), ids = identities(p);
        if (!eligible(p) || !safe(c, p) || ids.some(id=>protectedIds.has(id) || seen.has(id))) return false;
        ids.forEach(id=>seen.add(id)); return true;
    });
}
function progressOf(companies, postings, {rules,session,batch,at,ghRun}, workingIds = []) {
    const working = new Set(workingIds);
    const inProgress = working.size;
    const ps = scope(companies, postings).filter(p=>p.recovery?.state!=='recovered' || matching(p,companyOf(companies,p),rules));
    const current = ps.filter(p => !working.has(p.id) && matching(p, companyOf(companies,p), rules));
    const checked = current.filter(p => terminal.has(p.recovery.state)).length;
    const blocked = current.filter(p => p.recovery.state === 'blocked').length;
    const ready = current.filter(p => p.recovery.state === 'candidate').length;
    const sessionRecovered = postings.filter(p => p.recovery?.state === 'recovered' && p.recovery.session === session).length;
    const recovered = current.filter(p=>p.recovery.state==='recovered').length;
    const left = Math.max(0, ps.length - checked - inProgress);
    return {session,rules,phase:'reviewing',total:ps.length,checked,inProgress,left,recovered,sessionRecovered,
        rejected:current.filter(p=>['rejected','closed'].includes(p.recovery.state)).length,blocked,ready,batch,updatedAt:at,ghRun};
}
async function history(db, session) {
    const {results} = await db.prepare('SELECT result FROM finished_runs WHERE run > ? AND run < ? ORDER BY run DESC LIMIT ?').bind('recovery:', 'recovery;', 100).all();
    return results.map(r=>JSON.parse(r.result).recovery).find(p=>p?.session===session);
}
const resultOf = (ctx, progress, next, error) => ({session:ctx.session,next,progress,recovery:progress,ghRun:ctx.ghRun,
    summary:`Recovery: ${progress.checked}/${progress.total} checked · ${progress.sessionRecovered}/10 recovered this session · ${progress.left} remaining${progress.blocked ? ` · ${progress.blocked} blocked` : ''}${progress.ready ? ` · ${progress.ready} ready` : ''}`,...(error&&{error})});
async function retry(fn) { try { return await fn(); } catch(e) { if(!e.stale) throw e; return fn(); } }
const metadata = (ctx, p, c, state, reason, review) => ({rules:ctx.rules,input:signature(p,c),state,reason:text(reason),at:ctx.at,session:ctx.session,...(review&&{review})});

export async function prepareRecovery(db, dir, repoDir, {at = new Date().toISOString(),session='',ghRun='',deps = {fetchImpl:fetch,lookup:dnsLookup}} = {}) {
    const rules = recoveryRules(repoDir);
    session ||= `${at}:${ghRun}`.replace(/[^A-Za-z0-9:_-]/g,'-');
    const previous = await history(db,session);
    const ctx = {at,ghRun,session,rules,batch:(previous?.batch ?? 0)+1,jobs:[]};
    const model = resolveRoute(loadModels(repoDir),{workflow:'recovery'}).searchers[0];
    const run = runKey(at,ghRun,'0-prepare');
    const already = await finishedResult(db,run);
    if (already) {
        const saved = JSON.parse(read(join(dir,'context.json')) || '{}');
        if (!Array.isArray(saved.jobs)) throw new Error('Recovery prepare already recorded; frozen context is missing');
        return {model,count:saved.jobs.length,session:already.session,next:already.next,progress:already.progress};
    }
    await retry(async()=>{
        const cr = await loadAll(db,'companies'), pr = await loadAll(db,'postings');
        const cs = cr.map(r=>r.record), ps = pr.map(r=>r.record);
        const initial = progressOf(cs,ps,ctx);
        const todo = scope(cs,ps).filter(p=>{
            const c=companyOf(cs,p);
            return p.recovery?.state!=='recovered' && (!matching(p,c,rules) || (p.recovery.state==='candidate') || (p.recovery.state==='blocked' && p.recovery.session!==session));
        }).sort((a,b)=>{
            const priority=p=>matching(p,companyOf(cs,p),rules) ? p.recovery.state==='candidate'?0:p.recovery.state==='blocked'?2:1 : 1;
            return priority(a)-priority(b);
        }).slice(0, ctx.batch > 30 || initial.sessionRecovered >= 10 ? 0 : RECOVERY_BATCH);
        const changes=[], guard=new Set(), boards=new Map(); ctx.jobs=[];
        let recovered=initial.sessionRecovered;
        for(const p of todo) {
            if(recovered>=10)break;
            const c=companyOf(cs,p);
            let live;
            try { live=official(p,c) ? await (deps?.readPosting ?? readPosting)(p,deps,{boards,board:knownBoard(c,ps),maxChars:200000,details:true}) : {state:'unread',text:''}; } catch { live={state:'unread',text:''}; }
            let next;
            if(live.state==='gone') next={...p,recovery:metadata(ctx,p,c,'closed','Official posting is no longer listed')};
            else if(live.state!=='ok' || !live.text) next={...p,recovery:metadata(ctx,p,c,'blocked','Official posting could not be read; requirements remain unknown')};
            else if(matching(p,c,rules) && p.recovery.state==='candidate' && p.recovery.sourceHash===hash(String(live.text))) {
                if(recovered<10) {next={...p,fit:p.recovery.review.fit,verdicts:{[p.recovery.review.by]:p.recovery.review.verdict},pay:findPay(String(live.text))||p.pay,checks:p.recovery.review.checks,assessment:p.recovery.review.assessment,overview:p.recovery.review.overview,modelSays:'lead',wasLead:true,posted:'yes',postedCheckedAt:at,recovery:metadata(ctx,p,c,'recovered',p.recovery.reason,{...p.recovery.review,at})}; delete next.filteredBy; delete next.filterReason; delete next.goneAt; delete next.postedWhy; next.recovery.sourceHash=hash(String(live.text)); next.recovery.input=signature(next,c); recovered++;}
            } else {
                const full=String(live.text), facts={};
                for(const key of ['name','domain','culture','fingerprint','size','stability','verdict']) facts[key]=text(c[key],500);
                facts.notes=[...notesOf(c),...notesOf(c,p.id)].slice(-4).map(n=>text(n.text,250));
                const job={postingId:p.id,companyKey:c.key,role:text(p.role,240),url:text(p.url,700),input:signature(p,c),guard:freshness(p,c),sourceHash:hash(full),
                    previous:{filterReason:text(p.filterReason,300),triageReason:text(p.triage?.reason,300),fit:Number.isInteger(p.fit)?p.fit:null,verdicts:[...Object.values(p.verdicts ?? {}),p.verdict,p.modelSays,p.recovery?.review?.verdict].map(v=>text(v,200)).filter(Boolean).slice(0,3)},
                    posting:{state:'ok',text:recoveryExcerpt(full),pay:text(findPay(full),250),location:text(p.location,200),incomplete:true,unknown:'Posting reader caps text; omitted requirements remain unknown.'},company:facts};
                if(JSON.stringify({...ctx,jobs:[...ctx.jobs,job],progress:initial}).length <= RECOVERY_CONTEXT_CHARS-1000) {
                    ctx.jobs.push(job);
                    if(p.recovery?.state==='candidate') next={...p,recovery:{...metadata(ctx,p,c,'blocked','Posting changed; a fresh assessment is required',p.recovery.review),sourceHash:job.sourceHash}};
                }
            }
            if(next) {changes.push({id:p.id,version:pr.find(r=>r.id===p.id).version,record:next}); ps[ps.findIndex(x=>x.id===p.id)]=next;guard.add(c.key);}
        }
        ctx.scriptCompleted=changes.length;
        ctx.progress=progressOf(cs,ps,ctx,ctx.jobs.map(j=>j.postingId));
        ctx.progress.phase=ctx.jobs.length?'reviewing':ctx.progress.left || ctx.progress.ready?'paused':'complete';
        if(previous?.rules && previous.rules!==rules) ctx.progress.message='Rules changed; reviewing jobs under the current rules.';
        if (ctx.jobs.length && !['claude','codex'].includes(loadModels(repoDir).models.find(m=>m.id===model)?.runner)) throw new Error('Recovery currently requires a Claude or Codex runner for no-web assessment');
        mkdirSync(dir,{recursive:true});
        const serialized=JSON.stringify(ctx); if(serialized.length>RECOVERY_CONTEXT_CHARS) throw new Error('Recovery context exceeds limit');
        writeFileSync(join(dir,'context.json'),serialized+'\n');
        const result=resultOf(ctx,ctx.progress,false);
        await writeRows(db,{postings:changes,companies:cr.filter(r=>guard.has(r.id)).map(r=>({...r})),finishedRun:{run,at,result}});
    });
    return {model,count:ctx.jobs.length,session,next:false,progress:ctx.progress};
}

export function cleanRecovery(raw,ctx) {
    const known=new Set(ctx.jobs.map(j=>j.postingId)), out=new Map();
    for(const item of (Array.isArray(raw?.items)?raw.items:Array.isArray(raw?.jobs)?raw.jobs:[]).slice(0,30)) {
        const id=item?.id ?? item?.postingId;
        const decision=item?.decision ?? ({recover:'recover',reject:'pass',pending:'unknown'}[item?.verdict]);
        if(!known.has(id)||out.has(id)||!['recover','pass','unknown'].includes(decision)) continue;
        if(decision==='recover' && item.fit<3) continue;
        const reason=text(item.reason), evidence=text(item.evidence,800);
        if(!reason || (decision!=='unknown' && (!evidence || !Number.isInteger(item.fit) || item.fit<1 || item.fit>5))) continue;
        const review={fit:item.fit,verdict:text(item.verdict,400)||decision};
        // A role already turned down once comes back only with US remote confirmed and no pay concern.
        if(decision==='recover') {
            const checks=cleanChecks(item.checks), mark=l=>checks.find(c=>c.label===l);
            const pay=mark('Pay'), loc=mark('Location');
            if(pay?.mark==='concern') { out.set(id,{decision:'pass',reason:text(`Pay concern: ${pay.value}`),evidence:text(pay.value,800),review:{fit:Math.min(item.fit,2),verdict:'Skip'}}); continue; }
            if(loc?.mark!=='good') {
                const why=loc?.value || 'no Location check';
                out.set(id,loc?.mark==='concern'
                    ? {decision:'pass',reason:text(`Remote US not met: ${why}`),evidence:text(why,800),review:{fit:Math.min(item.fit,2),verdict:'Skip'}}
                    : {decision:'unknown',reason:text(`Remote US not confirmed: ${why}`),evidence:'',review:{fit:item.fit,verdict:'Human review needed'}});
                continue;
            }
        }
        if(decision==='recover') Object.assign(review,{note:text(item.note,800),checks:cleanChecks(item.checks),assessment:cleanAssessment(item.assessment),overview:text(item.overview,1600),questions:Array.isArray(item.questions)?item.questions.slice(0,5).map(v=>text(v,300)).filter(Boolean):[]});
        out.set(id,{decision,reason,evidence,review});
    }
    return out;
}

export async function finishRecovery(db,outputDir,contextDir,{at,model,ghRun,remainingBatches=29}={}) {
    const run=runKey(at,ghRun,'1-finish'), done=await finishedResult(db,run); if(done) return done;
    const ctx=JSON.parse(read(join(contextDir,'context.json'))); ctx.at=at; ctx.ghRun=ghRun;
    let error='', verdicts=new Map();
    if(ctx.jobs.length) {
        if(read(join(outputDir,'status.txt')).trim()!=='ok') error='Recovery model did not finish ok';
        else try {const file=join(outputDir,'recovery.json'); if(statSync(file).size>2_000_000) throw new Error(); verdicts=cleanRecovery(JSON.parse(read(file)),ctx); if(verdicts.size!==ctx.jobs.length) error='Recovery output incomplete; unanswered jobs remain pending';} catch {error='Recovery model wrote no usable recovery.json';}
    }
    return retry(async()=>{
        const existing=await finishedResult(db,run); if(existing) return existing;
        const cr=await loadAll(db,'companies'),pr=await loadAll(db,'postings'),cs=cr.map(r=>r.record),ps=pr.map(r=>r.record);
        let recovered=Math.max(progressOf(cs,ps,ctx).sessionRecovered,ctx.progress?.sessionRecovered ?? 0),completed=ctx.scriptCompleted ?? 0; const changes=[],guard=new Set(), allowed=new Set(scope(cs,ps).map(p=>p.id));
        for(const job of ctx.jobs) {
            const v=verdicts.get(job.postingId), row=pr.find(r=>r.id===job.postingId),p=row?.record,c=p&&companyOf(cs,p);
            if(!v || !p || !allowed.has(p.id)|| !safe(c,p)||signature(p,c)!==job.input || (job.guard && freshness(p,c)!==job.guard)) continue;
            const state=v.decision==='unknown'?'blocked':v.decision==='pass'?'rejected':recovered<10?'recovered':'candidate';
            const review={...v.review,by:model,at,evidence:v.evidence};
            const next={...p,recovery:metadata(ctx,p,c,state,v.reason,review)};
            if(state==='recovered') {Object.assign(next,{modelSays:'lead',wasLead:true,fit:v.review.fit,verdicts:{[model]:review.verdict},pay:job.posting.pay||p.pay,posted:'yes',postedCheckedAt:at,checks:review.checks,assessment:review.assessment,overview:review.overview});delete next.filteredBy;delete next.filterReason;delete next.goneAt; delete next.postedWhy;recovered++;}
            next.recovery.sourceHash=job.sourceHash;
            next.recovery.input=signature(next,c);
            changes.push({id:p.id,version:row.version,record:next}); ps[ps.findIndex(x=>x.id===p.id)]=next;guard.add(c.key);completed++;
        }
        const progress=progressOf(cs,ps,ctx);
        const pending=scope(cs,ps).some(p=>p.recovery?.state!=='recovered' && (!matching(p,companyOf(cs,p),ctx.rules) || p.recovery?.state==='candidate'));
        const next=!error && completed>0 && pending && progress.sessionRecovered<10 && ctx.batch<30 && remainingBatches>0;
        progress.phase=error?'failed':next?'continuing':progress.left || progress.ready?'paused':'complete';
        if(!next && pending && !error && (ctx.batch>=30 || remainingBatches<=0)) progress.message='Batch limit reached; continue to resume';
        if(!completed && ctx.jobs.length && !error) progress.message='No jobs changed; owner decisions or job inputs moved.';
        const result=resultOf(ctx,progress,next,error);
        await writeRows(db,{postings:changes,companies:cr.filter(r=>guard.has(r.id)),finishedRun:{run,at,result}});
        return result;
    });
}

// A failed chain launch is another immutable progress event, leaving previous results intact.
export async function pauseRecovery(db, contextDir, {at,ghRun,message}={}) {
    const run=runKey(at,ghRun,'2-dispatch'), done=await finishedResult(db,run);
    if(done)return done;
    const ctx=JSON.parse(read(join(contextDir,'context.json')));
    const prior=await finishedResult(db,runKey(at,ghRun,'1-finish'));
    const progress={...(prior?.progress ?? ctx.progress),phase:'paused',inProgress:0,message:text(message)||'The next batch could not start. Continue to resume.'};
    progress.left += prior?.progress?.inProgress ?? ctx.progress?.inProgress ?? 0;
    const result=resultOf({...ctx,ghRun},progress,false);
    await writeRows(db,{finishedRun:{run,at,result}});
    return result;
}
