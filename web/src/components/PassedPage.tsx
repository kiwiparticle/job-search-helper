import { Link, useSearchParams } from 'react-router';
import { useState } from 'react';

import { useModels } from '../models';
import { useAct, useFloor, usePassed, usePassReasons } from '../data';
import { belowFloor, companyLine, dayText } from '../format';
import type { Company, Posting } from '../model';
import { PostingLink, RichText, Pay } from '../text';
import { CompanyLink } from './CompanyLink';
import { Decide } from './Decide';
import { ReviewJobButton } from './ReviewJobButton';
import { Chip, PostedNote } from './Tags';
import { ActionButton } from '../toast';
import { worthAnotherLook } from '../../../lib/passedReview.js';
import { IntakePanel } from './IntakePanel';
import { Button, Loading } from './ui';

// The list runs to thousands of rows, and drawing them all freezes a phone for seconds.
const STEP = 100;

export function PassedPage() {
    const [limit, setLimit] = useState(STEP);
    const { jobs: modelJobs, filtered, reviewSuggested, dropped, dismissed, isPending, isError } = usePassed();
    const act = useAct();
    const floor = useFloor();
    const { label } = useModels();
    const [params, setParams] = useSearchParams();
    const show = params.get('show');
    const tab = show === 'companies' ? 'companies' : show === 'dropped' ? 'dropped' : 'jobs';
    // The Filtered chip lists roles the sweep filter (data/sweep-filter.json) passed on, with its reason.
    const jobs = show === 'filtered' ? filtered : show === 'review' ? reviewSuggested : [...modelJobs].sort((a, b) => Number(worthAnotherLook(b.p)) - Number(worthAnotherLook(a.p)));

    const reasons = usePassReasons().data ?? {};
    const reasonOf = (p: Posting) => reasons[p.id] ?? '—';

    if (isPending) return <Loading />;
    if (isError) return <p className="empty" role="alert">Couldn't load this. Reload to try again.</p>;

    const readJob = ({ p, company }: (typeof jobs)[number]) => ({ company: company.name, jobs: [{ postingId: p.id, leadKey: p.leadKey, role: p.role, url: p.url }] });
    // Jobs of one company go in one entry: the server keeps a single entry per company.
    const merge = (rows: { company: string; jobs?: unknown[]; verdict?: boolean }[]) => [...rows.reduce((m, r) => {
        const o = m.get(r.company) ?? { company: r.company };
        m.set(r.company, { ...o, ...(r.jobs && { jobs: [...((o as { jobs?: unknown[] }).jobs ?? []), ...r.jobs] }), ...(r.verdict && { verdict: true }) });
        return m;
    }, new Map<string, object>()).values()];
    const markRead = (rows: Parameters<typeof merge>[0], done: string) => act({ type: 'markPassedRead', read: merge(rows) }, done);
    // Suggested rule-outs need a yes or no, so Mark all read leaves them.
    const readable = dismissed.filter((c) => !c.ruleOutSuggested);
    const says = (p: Posting) => Object.entries(p.verdicts ?? {}).map(([m, v]) => `${m}: ${v}`).join(', ');

    const pick = (show?: string) => { setLimit(STEP); setParams(show ? { show } : {}, { replace: true }); };
    const more = (total: number) => total > limit && <p className="more-rows"><Button type="button" onClick={() => setLimit(limit + STEP)}>Show {Math.min(STEP, total - limit)} more</Button> <span className="muted small">{limit} of {total.toLocaleString('en-US')}</span></p>;
    const listed = tab === 'jobs' ? jobs.length : dismissed.length;

    return (
        <>
            <h1 className="sr-only">Passed</h1>
            <div className="chips chips-scroll">
                <Chip on={show === 'review'} onClick={() => pick('review')}>Worth another look ({reviewSuggested.length})</Chip>
                <Chip on={tab === 'jobs' && !['filtered', 'review', 'intake'].includes(show ?? '')} onClick={() => pick()}>Jobs ({modelJobs.length})</Chip>
                <Chip on={show === 'filtered'} onClick={() => pick('filtered')}>Filtered ({filtered.length})</Chip>
                <Chip on={tab === 'dropped'} onClick={() => pick('dropped')}>Dropped from Saved ({dropped.length})</Chip>
                <Chip on={tab === 'companies'} onClick={() => pick('companies')}>Companies ({dismissed.length})</Chip>
                <Chip on={show === 'intake'} onClick={() => pick('intake')}>Intake records</Chip>
            </div>
            {show === 'intake' ? <IntakePanel /> : <>
            {show === 'review' && <p className="muted small">Borderline passes and uncertain decisions, highlighted for your judgment. Their verdicts haven't changed.</p>}
            {tab !== 'dropped' && listed > 0 && (
                <div className="actions">
                    <ActionButton
                        title="Mark everything listed here as read."
                        confirm={`Mark all ${listed.toLocaleString('en-US')} as read${listed > limit ? ', including the ones not shown' : ''}?`}
                        action={() => tab === 'jobs'
                            ? markRead(jobs.map(readJob), `Marked ${jobs.length} read.`)
                            : readable.length ? markRead(readable.map((c) => ({ company: c.name, verdict: true })), 'Marked read. Suggested rule-outs still need your yes or no.') : Promise.resolve()}
                    >Mark all read</ActionButton>
                </div>
            )}
            {tab === 'dropped' ? (dropped.length === 0 ? <p className="empty">Nothing dropped from Saved.</p> : (
                <div className="table-box">
                    <table className="list cards">
                        <thead><tr><th scope="col">Company</th><th scope="col">Role</th><th scope="col">Why</th><th scope="col">Skipped</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                        <tbody>
                            {dropped.map((d) => (
                                <tr key={`${d.key}:${d.postingId}`}>
                                    <td><CompanyLink company={d.co} /></td>
                                    <td><strong>{d.role}</strong> <PostingLink url={d.url} /></td>
                                    <td className="small">{d.reasons.filter((r) => r.state === 'skipped' && r.at >= d.fromSaved).map((r) => r.reason).filter(Boolean).join(' · ') || '—'}</td>
                                    <td className="small nowrap">{dayText(d.fromSaved)}</td>
                                    <td><Decide kind="save" body={{ company: d.company, postingId: d.postingId, leadKey: d.leadKey, role: d.role, url: d.url }} done={`Saved ${d.role} again.`} title="Put this job back in Saved.">Save</Decide></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )) : tab === 'jobs' ? (jobs.length === 0 ? <p className="empty">Nothing passed.</p> : (
                <div className="table-box">
                    <table className="list cards">
                        <thead><tr><th scope="col">Job</th><th scope="col">Pay</th><th scope="col">Reason</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                        <tbody>
                            {jobs.slice(0, limit).map(({ p, company }) => (
                                <tr key={p.id}>
                                    <td className="job-cell"><Link to={`/jobs/${p.id}`}><strong>{p.role}</strong></Link> <PostingLink url={p.url} /><div className="co muted"><CompanyLink company={company} />{companyLine(company) && <span className="meta small">{companyLine(company)}</span>}<PostedNote posting={p} /></div><div className="meta">{says(p)}</div></td>
                                    <td className={belowFloor(p, floor) ? 'c-pay small nowrap low' : 'c-pay small nowrap'}><Pay posting={p} /></td>
                                    <td className="small">{worthAnotherLook(p) && <><span className="tag">Worth another look</span>{' '}</>}{p.filteredBy != null ? <><span className="tag">Filtered</span> {p.filterReason}</> : p.triage?.keep === false ? <><span className="tag">Triaged out</span> {p.triage.reason}</> : <RichText text={reasonOf(p)} />}</td>
                                    <td>
                                        <div className="actions row-actions"><ActionButton title="Keep this job on your list despite the models." action={() => act({ type: 'saveJob', company: company.name, postingId: p.id, leadKey: p.leadKey, role: p.role, url: p.url }, `Saved ${p.role}.`)}>Save</ActionButton><ReviewJobButton company={company.name} role={p.role} url={p.url} />
                                        <ActionButton title="You agree with the models. Hides this job, like Skip this role." action={() => markRead([readJob({ p, company })], 'Marked read.')}>Mark read</ActionButton></div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {more(jobs.length)}
                </div>
            )) : (dismissed.length === 0 ? <p className="empty">Nothing dismissed.</p> : (
                <div className="table-box">
                    <table className="list cards">
                        <thead><tr><th scope="col">Company</th><th scope="col">Stance</th><th scope="col">Models said</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                        <tbody>
                            {dismissed.slice(0, limit).map((c) => (
                                <tr key={c.key}>
                                    <td><CompanyLink company={c}><strong>{c.name}</strong></CompanyLink></td>
                                    <td className="small">{c.stance || '—'}</td>
                                    {c.ruleOutSuggested && c.stance !== 'Ruled out' ? (
                                        <>
                                            <td className="small"><span className="tag">Rule out?</span> {label(c.ruleOutSuggested.by)} suggests ruling it out.{c.ruleOutSuggested.reason && <div className="meta"><RichText text={c.ruleOutSuggested.reason} /></div>}</td>
                                            <td className="nowrap"><ActionButton className="primary" title="Rule out the whole company. Its roles stop showing." confirm={`Rule out ${c.name}?`} action={() => act({ type: 'setStance', company: c.name, stance: 'Ruled out', ruleOutAsked: true }, `Ruled out ${c.name}.`)}>Rule out</ActionButton>{' '}
                                                <ActionButton title="Keep the company. Its stance becomes yours, so runs stop suggesting this." action={() => act({ type: 'keepCompany', company: c.name }, `Kept ${c.name}.`)}>Keep</ActionButton></td>
                                        </>
                                    ) : (
                                        <>
                                            <td className="small">{c.verdict}{c.reason && <div className="meta"><RichText text={c.reason} /></div>}</td>
                                            <td className="nowrap"><ActionButton title="You agree with the models. Hides this company here until its verdict changes." action={() => markRead([{ company: c.name, verdict: true }], 'Marked read.')}>Mark read</ActionButton>{' '}
                                                <ActionButton title="Flag this company for you to look at later." action={() => act({ type: 'setStance', company: c.name, stance: 'To review' }, `${c.name}: Review later.`)}>Review later</ActionButton></td>
                                        </>
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {more(dismissed.length)}
                </div>
            ))}
            </>}
        </>
    );
}
