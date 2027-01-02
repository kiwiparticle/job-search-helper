import { Menu } from '@base-ui/react/menu';
import { CompanyLink } from './CompanyLink';
import { Link, useParams } from 'react-router';
import { findLead, isSweepRun, reviewRuns } from '../../../lib/writeUp.js';
import { recoveredWriteUp } from '../../../lib/recoveredWriteUp.js';
import { ASSESSMENT_LISTS } from '../../../lib/assessment.js';
import { applicationFor, appliedTo, companyOf, jobEntry } from '../../../lib/tags.js';
import { NextStep, StageControls } from './ApplicationsPage';
import { companyAge, fingerprintText } from '../format';
import { mergedChecks, Scorecard } from './Scorecard';
import { useAct, useCompanies, useKits, usePassReasons, usePostings, useReport, useReportWriteUp } from '../data';
import { nowPass } from '../../../lib/newQueue.js';
import { FlagButton } from './FlagButton';
import { Decide, skipDone } from './Decide';
import { ReviewJobButton } from './ReviewJobButton';
import { ActionsMenu } from './Actions';
import { ApplyButton, RetryKitButton, useKitStatus } from './ApplyButton';
import { OpenAction } from './OpenAction';
import { MARK_APPLIED } from '../actions';
import { NewKitPopup } from './NewKit';
import type { Application, Check, Company, JobEntry, Posting, RunLead, Verdict } from '../model';
import { ExtLink, RichText } from '../text';
import { safeHref } from '../../../lib/safe.js';
import { ActionButton } from '../toast';
import { AskPanel } from './AskPanel';
import { Notes } from './Notes';
import { CompanyPanel, dateOf, NotFound, useTimelineRows, Working } from './CompanyPage';
import { FactText as Fact, JobTags, PostedNote, SiteLink, Tag } from './Tags';
import { opinionsOf, useModels } from '../models';
import { Button, Fold, Tabs, Tip, Loading } from './ui';

import { useState, type ReactNode } from 'react';

const MARK = { good: '✓ good', concern: '! concern', unknown: '? unknown' } as Record<string, string>;
type Assessment = Partial<Record<'for' | 'against' | 'unknown', string[]>>;
type Estimate = { range: string; confidence: string; basis: string };
const text = (v: unknown) => (typeof v === 'string' ? v : '');

function CheckCell({ c }: { c?: Check }) {
    if (!c) return <td className="muted">Not checked</td>;
    return <td><span className={`m ${c.mark}`}>{MARK[c.mark] ?? c.mark}</span> {c.value}</td>;
}

type WriteUp = Pick<RunLead, 'claude' | 'codex' | 'opinions' | 'questions'>;

const ICON: Record<string, string> = { good: '✓', concern: '!', unknown: '?' };
const DOT: Record<string, string> = { good: 'good', concern: 'warn', unknown: 'unk', differ: 'warn' };
// Checks are grouped by what needs attention. Every row shows what each model said.
const CHECK_GROUPS = [['concern', 'Concerns'], ['differ', 'Models differ'], ['good', 'Looks fine'], ['unknown', "Couldn't verify"]] as const;

function Checks({ posting }: { posting: WriteUp }) {
    const { label } = useModels();
    const rows = mergedChecks(posting);
    if (!rows.length) return null;
    const line = (who: string, c?: Check) => (
        <div key={who}><em>{who}</em>{c ? <span><b className={`mk ${c.mark}`}>{ICON[c.mark] ?? '?'}</b> <RichText text={c.value} /></span> : <span className="muted">Not checked</span>}</div>
    );
    return (
        <div className="section checks">
            <h3>Checks</h3>
            {CHECK_GROUPS.map(([g, title]) => {
                const inGroup = rows.filter((r) => r.mark === g);
                if (!inGroup.length) return null;
                return (
                    <div key={g} className="check-group">
                        <h4>{title} <span className="muted">{inGroup.length}</span></h4>
                        <div className="check-rows">
                            {inGroup.map((r) => (
                                <div key={r.label} className={g === 'differ' ? 'check-row flag' : 'check-row'}>
                                    <span className="check-label"><i className={`dot ${DOT[g]}`} />{r.label}</span>
                                    <div className="check-say">{r.by.map((b) => line(label(b.id), b.check))}</div>
                                </div>
                            ))}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function AssessmentBlock({ posting }: { posting: WriteUp }) {
    const { label } = useModels();
    const says = opinionsOf(posting);
    if (!says.some(([, v]) => v.assessment || v.payEstimate)) return null;
    return (
        <section className="section assessment" aria-label="Assessment"><h3>Assessment</h3>
            <div className="verdicts">
                {says.map(([id, v]) => {
                    const a = v.assessment as Assessment | undefined;
                    const est = v.payEstimate as Estimate | undefined;
                    return (
                        <div key={id}>
                            <h4>{label(id)}</h4>
                            {est && <p className="estimate"><strong>Pay estimate: {est.range}</strong> <span className="small">{est.confidence} confidence, unverified. <RichText text={est.basis} /></span></p>}
                            {(ASSESSMENT_LISTS as [keyof Assessment, string][]).map(([k, name]) => a?.[k]?.length ? <div key={k}><h5>{name}</h5><ul className="plain">{a[k]!.map((x) => <li key={x}><RichText text={x} /></li>)}</ul></div> : null)}
                            {!a && <p className="muted small">No assessment.</p>}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}

// What the actions need to know about a job. A posting has all of it; a job entry with no posting yet has its key as id.
export type JobRef = { id: string; role: string; url?: string; leadKey: string; feed?: string };

// Save, Skip and the Actions menu. `review` (an unjudged role) puts Review first.
export function JobActions({ company, job, review }: { company: Company; job: JobRef; review?: boolean }) {
    const app = applicationFor(company, job);
    const ctx = { company: company.name, role: job.role, url: job.url, postingId: job.id, leadKey: job.leadKey, ...(app && app.outcome !== 'applied' && { closedApplication: app.id }) };
    const body = { company: company.name, postingId: job.id, leadKey: job.leadKey, role: job.role, url: job.url };
    const [kitOpen, setKitOpen] = useState(false);
    const state = company.jobs[job.id]?.state;
    // An application for this posting, or an open one for the same role (the same rule as the New queue).
    const { data: postings = [] } = usePostings();
    const open = Boolean(appliedTo(company, job));
    const applying = state === 'applying' && !open;
    const status = useKitStatus(company.name, job.role, job.id, company.jobs[job.id]?.kitStartedAt);
    return (
        <div className="actions row-actions">
            {review && <ReviewJobButton company={company.name} role={job.role} url={job.url} />}
            {applying ? (
                <>
                    <OpenAction def={MARK_APPLIED} ctx={ctx} className="primary">Mark applied</OpenAction>
                    {status.state === 'ready' ? <Link className="btn apply-kit-link" to={`/kits/${status.kit}`}>Open kit</Link>
                        : status.state === 'drafting' ? <Button disabled>Drafting kit…</Button>
                        : <RetryKitButton company={company} job={job} failedUrl={status.url} />}
                </>
            ) : (
                <>
                    {/* A kit already made for this job (from Kits): open it; starting another would replace it. */}
                    {!open && (status.state === 'ready' ? <Link className="btn apply-kit-link" to={`/kits/${status.kit}`}>Open kit</Link> : <ApplyButton company={company} job={job} />)}
                    {!open && status.state === 'failed' && <RetryKitButton company={company} job={job} failedUrl={status.url} applying={false} />}
                    {state !== 'saved' && <Decide kind="save" body={body} done={`Saved ${job.role}.`} title="Keep this job on your list. It shows as Saved." hotkey="v">Save</Decide>}
                    <FlagButton company={company} job={job} />
                </>
            )}
            <Decide kind="skip" body={body} done={skipDone(company, job, postings)} title="Hide this one role. The company stays tracked." hotkey="s">Skip this role</Decide>
            <ActionsMenu item="job" ctx={ctx} omit={[...(review ? ['reviewJob'] : []), ...(applying ? ['markApplied'] : [])]}>
                {/* Making a second kit is refused, so a job that has one opens it. */}
                {status.state === 'ready' ? <Menu.Item className="menu-item" render={<Link to={`/kits/${status.kit}`} />}>Open kit</Menu.Item>
                    : status.state === 'drafting' ? <Menu.Item className="menu-item" disabled>Drafting kit…</Menu.Item>
                    : <Tip text="Draft a resume and cover letter for this job. One model writes, the other critiques."><Menu.Item className="menu-item" onClick={() => setKitOpen(true)}>Make application kit…</Menu.Item></Tip>}
            </ActionsMenu>
            <NewKitPopup open={kitOpen} onOpenChange={setKitOpen} job={{ company: company.name, role: job.role, url: job.url, postingId: job.id }} />
        </div>
    );
}

// `run` is the run whose report the write-up came from; a recovery's own write-up has none.
export function useWriteUp(posting?: Posting) {
    const { data, isPending } = useReportWriteUp(posting);
    const recovery = recoveredWriteUp(posting, data?.newest) as RunLead | null;
    // No run yet (a job the owner added): the query is disabled and would read as pending forever.
    return { pending: !recovery && reviewRuns(posting).length > 0 && isPending, lead: recovery ?? data?.lead ?? undefined, run: recovery ? null : data?.run ?? null };
}

function Verdicts({ lead }: { lead: RunLead }) {
    const { label } = useModels();
    // Old reports always had both columns, so a model that said nothing still reads "Not reviewed".
    const ids = lead.opinions ? Object.keys(lead.opinions) : ['claude', 'codex'];
    return (
        <>
            <section className="verdict-box" aria-label="Model verdicts">
                {ids.map((id) => {
                    const v = lead.opinions ? lead.opinions[id] : lead[id as 'claude' | 'codex'];
                    return <div key={id} className="v"><span className="who">{label(id)}</span><strong>{text(v?.verdict) || 'Not reviewed'}</strong><p className="small"><RichText text={text(v?.note)} /></p></div>;
                })}
            </section>
            {lead.reviewed === false && <p className="muted small">Unreviewed.</p>}
        </>
    );
}

// The runs before the newest, newest first.
const earlierRuns = (posting: Posting): string[] => reviewRuns(posting).slice(1);

// One earlier review, in full. The fold mounts it, and so loads its report, only when opened.
function EarlierReview({ run, posting }: { run: string; posting: Posting }) {
    const { data: report, isPending } = useReport(run);
    const lead = findLead(report, posting) as RunLead | undefined;
    return isPending ? <p className="muted small">Loading…</p> : lead ? <WriteUp lead={lead} /> : <p className="muted small">No write-up saved in this run.</p>;
}

// The History tab: the company timeline, this job's Skip/Save reasons, earlier reviews and the run that found it, newest first.
function useJobHistory(company: Company, posting?: Posting, entry?: JobEntry) {
    const postings = (usePostings().data ?? []).filter((p) => p.companyKey === company.key);
    const line = (text: ReactNode, date: string) => <><div className="timeline-text">{typeof text === 'string' ? <RichText text={text} /> : text}</div><span className="muted small">{date}</span></>;
    const earlier = posting ? earlierRuns(posting) : [];
    const rows: { date: string; node: ReactNode }[] = [
        ...(entry?.reasons ?? []).map((r) => ({ date: r.at, node: line(`${r.state === 'skipped' ? 'Skipped' : 'Saved'}: ${r.reason}`, r.at) })),
        ...useTimelineRows(company, postings).map((r) => ({ date: r.date, node: line(r.text, r.date) })),
        ...earlier.map((r) => ({ date: dateOf(r), node: line(<>Reviewed in run <Link to={`/runs/${r}`}>{r}</Link></>, dateOf(r)) })),
        ...(posting?.firstRun ? [{ date: dateOf(posting.firstRun), node: line(isSweepRun(posting.firstRun) ? `Found by board sweep ${posting.firstRun}` : <>Found in run <Link to={`/runs/${posting.firstRun}`}>{posting.firstRun}</Link></>, dateOf(posting.firstRun)) }] : []),
    ];
    return rows.sort((a, b) => b.date.localeCompare(a.date));
}

function WriteUp({ lead }: { lead: RunLead }) {
    return (
        <div className="job-cols">
            <div>
                {lead.overview && <section className="section" aria-label="Job overview"><h3>About the job</h3><p><RichText text={lead.overview} /></p></section>}
                <AssessmentBlock posting={lead} />
                {(lead.questions ?? []).length > 0 && <div className="section"><h3>Questions for the recruiter screen</h3><ul className="plain">{(lead.questions ?? []).map((q) => <li key={q}><RichText text={q} /></li>)}</ul></div>}
            </div>
            <div>
                <Verdicts lead={lead} />
                <Checks posting={lead} />
            </div>
        </div>
    );
}

function JobTab({ posting, lead, run, pending }: { posting?: Posting; lead?: RunLead; run: string | null; pending: boolean }) {
    if (!posting) return <p className="muted">Waiting for the next posting check.</p>;
    const [newest, ...before] = reviewRuns(posting);
    // The newest run wrote little or nothing on this job, so an older write-up shows, and the newest joins the list below.
    const older = Boolean(run) && run !== newest;
    const others = older ? [newest, ...before].filter((r) => r !== run) : before;
    return (
        <>
            {older && <p className="muted small">Written in run <Link className="inline" to={`/runs/${run}`}>{run}</Link>. Later runs have no full write-up.</p>}
            {pending ? <p className="muted small">Loading the write-up…</p>
                : lead ? <WriteUp lead={lead} />
                : <p className="muted small">{newest ? 'No write-up saved for this job.' : 'The models haven\'t reviewed this job yet. No write-up exists.'}</p>}
            {others.length > 0 && (
                <section className="section" aria-label={older ? 'Other reviews' : 'Earlier reviews'}><h3>{older ? 'Other reviews' : 'Earlier reviews'}<span className="count-chip">{others.length}</span></h3>
                    {others.map((r) => <Fold key={r} className="earlier-run" title={`Run ${r}`}><EarlierReview run={r} posting={posting} /></Fold>)}
                </section>
            )}
        </>
    );
}

// The company under the job title, in the order that helps the decision. A row with no value is left out.
function CompanyFacts({ company }: { company: Company }) {
    // Age, size and funding keep their "unverified" marking (FactText), joined by dots.
    const size = [companyAge(company.founded), company.size, company.funding].filter(Boolean);
    const rows: [string, ReactNode][] = [
        ['Fingerprint', company.fingerprint && <RichText text={fingerprintText(company.fingerprint)} />],
        ['Culture', company.culture && <RichText text={company.culture} />],
        ['What they do', company.domain && <RichText text={company.domain} />],
        ['Size', size.length > 0 && size.map((f, i) => <span key={i}>{i > 0 && ' · '}<Fact text={f} /></span>)],
    ];
    const shown = rows.filter(([, v]) => v);
    if (!shown.length) return null;
    return (
        <dl className="saved-facts" aria-label="Company">
            {shown.map(([label, v]) => <div key={label}><dt>{label}</dt><dd>{v}</dd></div>)}
        </dl>
    );
}

// Why a former lead's newest verdict is pass, from the run that judged it last.
function PassWhy({ posting }: { posting: Posting }) {
    const why = usePassReasons().data?.[posting.id];
    return <p className="small"><strong>Why models now say pass:</strong> {why ?? 'No reason saved.'} <Link className="inline" to={`/runs/${posting.lastRun}`}>See the run</Link></p>;
}

export function JobPanel({ company, posting, id, entry, openLink, unjudged }: { company: Company; posting?: Posting; id?: string; entry?: JobEntry; openLink?: boolean; unjudged?: boolean }) {
    const act = useAct();
    const { data: kits = [] } = useKits();
    const { lead, run, pending } = useWriteUp(posting);
    const e = entry ?? (posting && jobEntry(company, posting));
    const job: JobRef = posting ?? { id: id ?? '', role: e?.role ?? '', url: e?.url, leadKey: e?.leadKey ?? '' };
    const gone = posting?.posted === 'no';
    const app: Application | undefined = applicationFor(company, job);
    const history = useJobHistory(company, posting, e);
    return (
        <article className="card detail-card" aria-label={`${job.role} job`}>
            {/* Wide: pinned to the top. Phones: its parts join the card, the buttons pinned at the bottom. */}
            <div className="head-line">
                <span className="head-who"><CompanyLink company={company} />{company.stance && (!app || company.stance === 'Ruled out') && <Tag tone={company.stance === 'Ruled out' ? 'bad' : 'plain'}>{company.stance}</Tag>}{posting && <JobTags company={company} posting={posting} kits={kits} />}</span>
                <JobActions company={company} job={job} review={unjudged} />
            </div>
            <header className="job-head">
                {/* In the New pane the title opens the job's own page in a new tab. */}
                <div className="title-row">
                    {openLink ? <h2><a href={`#/jobs/${job.id}`} target="_blank" rel="noopener">{job.role}</a></h2> : <h1>{job.role}</h1>}
                    <Working company={company.name} role={job.role} />
                </div>
                {app?.outcome === 'applied' && <div className="actions"><StageControls company={company} app={app} /><span className="small"><NextStep app={app} /></span></div>}
                {app && app.outcome !== 'applied' && <p className="small muted">Applied {app.approx ? 'about ' : ''}{app.appliedOn}</p>}
            </header>
            {e?.state === 'skipped' && <p className="small"><Tag>Skipped</Tag> {e.reasons?.filter((r: { state: string; reason: string }) => r.state === 'skipped' && r.reason).pop()?.reason}</p>}
            {posting && nowPass(posting) && <PassWhy posting={posting} />}
            {gone && (
                <div className="gone-box" role="status">
                    <span><strong>This posting was taken down.</strong> {posting.postedCheckedAt && <span className="muted small">Found missing on the {posting.postedCheckedAt.slice(0, 10)} check.</span>}</span>
                    <ActionButton title="Acknowledge that this posting was taken down and clear it from New." className="primary" action={() => act({ type: 'markSeen', seen: [{ company: company.name, postingId: job.id, leadKey: posting.leadKey, goneAt: posting.goneAt }] }, 'Marked seen.')}>Mark seen</ActionButton>
                </div>
            )}
            {posting?.update && e?.state === 'saved' && e.seenUpdate !== posting.update.run && !app && (
                <div className="gone-box update-box" role="status">
                    <span><strong>A search updated this saved job:</strong> {posting.update.what.join(', ')}. {posting.update.why && <>{posting.update.why} </>}<Link className="inline" to={`/runs/${posting.update.run}`}>See the run</Link></span>
                    <ActionButton title="Clear this update from New. The job stays saved." className="primary" action={() => act({ type: 'markSeen', seen: [{ company: company.name, postingId: job.id, leadKey: posting.leadKey, update: posting.update!.run }] }, 'Marked seen.')}>Mark seen</ActionButton>
                </div>
            )}
            {posting && <Scorecard posting={posting} lead={lead} pending={pending} />}
            <CompanyFacts company={company} />
            <p className="links-row">
                {job.url && <ExtLink href={job.url} className="posting" data-key="o">Posting</ExtLink>}
                <SiteLink company={company} />
                {safeHref(company.careersUrl) && <ExtLink href={company.careersUrl!}>Careers</ExtLink>}
                {posting && <PostedNote posting={posting} />}
            </p>
            <Notes company={company} postingId={job.id} />
            <Tabs label="Job sections" defaultValue="job" tabs={[
                { value: 'job', label: 'Job', panel: <JobTab posting={posting} lead={lead} run={run} pending={pending} /> },
                { value: 'company', label: 'Company', panel: <CompanyPanel company={company} bare /> },
                { value: 'ask', label: 'Ask', panel: <AskPanel company={company.name} postingId={job.id} role={job.role} open /> },
                { value: 'history', label: <>History <span className="muted">{history.length}</span></>, panel: history.length
                    ? <ul className="postings history">{history.map((r, i) => <li key={i}>{r.node}</li>)}</ul>
                    : <p className="muted small">No history yet.</p> },
            ]} />
        </article>
    );
}

export function JobPage() {
    const { id } = useParams();
    const companies = useCompanies();
    const postings = usePostings();
    if (companies.isPending || postings.isPending) return <Loading />;
    const posting = postings.data?.find((p) => p.id === id);
    const company = posting ? companyOf(companies.data ?? [], posting) : companies.data?.find((c) => id && c.jobs[id]);
    if (company && (posting || (id && company.jobs[id]))) return <JobPanel company={company} posting={posting} id={id} entry={id ? company.jobs[id] : undefined} />;
    return <NotFound what="Job" to="/jobs" label="Back to Jobs" />;
}
