import { useState } from 'react';
import { CompanyLink } from './CompanyLink';
import { Link, useSearchParams } from 'react-router';
import { useAct, useCompanies, useJobs, usePostings } from '../data';
import { Chip, LinkRow } from './Tags';
import { Button, Choice } from './ui';
import { Fingerprint, Score } from './JobsPage';
import { RichText } from '../text';
import { monitoringStatuses } from '../../../lib/monitoringStatus.js';
import { activeApplication } from '../../../lib/tags.js';
import type { Company } from '../model';
import { fingerprintScore, isOutstanding } from '../format';
import { InlineForm } from './CompanyPage';

// Company sorts A→Z; the number columns sort highest first, a blank last.
const SORTS = [['name', 'Company'], ['fit', 'Best fit'], ['fingerprint', 'Fingerprint'], ['jobs', 'Open jobs'], ['postings', 'Postings']] as const;
type SortId = typeof SORTS[number][0];
const MINS = [{ value: '', label: 'Any' }, ...[2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 5 ? '5' : `${n}+` }))];

const STATUSES = ['Watching', 'To review', 'Dormant', 'Ruled out', 'Active application', 'Not placed', 'Outstanding', 'Needs board check'];

// One filter chip's test; stance chips match the stance, the last two match what the records say.
const matches = (c: Company, f: string) => f === 'All' ? Boolean(c.stance) || Boolean(activeApplication(c))
    : f === 'Active application' ? Boolean(activeApplication(c))
        : f === 'Outstanding' ? isOutstanding(c) && c.stance !== 'Ruled out'
        : f === 'Not placed' ? !c.stance : c.stance === f;

export function CompaniesPage() {
    const { data, isPending, isError } = useCompanies();
    const postings = usePostings().data ?? [];
    const [params, setParams] = useSearchParams();
    const { rows: jobs } = useJobs();
    const act = useAct();
    const [adding, setAdding] = useState(false);
    if (isPending) return <p className="empty">Loading…</p>;
    if (isError) return <p className="empty" role="alert">Couldn't load. Reload to try again.</p>;

    const set = (name: string, value: string | null) => setParams((p) => { if (value) p.set(name, value); else p.delete(name); return p; }, { replace: true });
    const filter = params.get('status') ?? 'All';
    const sort: SortId = SORTS.find(([id]) => id === params.get('sort'))?.[0] ?? 'name';
    const minFit = Number(params.get('fit') ?? 0);
    const minFp = Number(params.get('fp') ?? 0);

    // Best fit and count across the company's open jobs (the Jobs page's list).
    const stats = new Map<string, { fit: number; jobs: number }>();
    for (const { company, posting } of jobs) {
        const s = stats.get(company.key) ?? { fit: -1, jobs: 0 };
        stats.set(company.key, { fit: Math.max(s.fit, posting.fit ?? -1), jobs: s.jobs + 1 });
    }
    const fitOf = (c: Company) => stats.get(c.key)?.fit ?? -1;
    const fpOf = (c: Company) => fingerprintScore(c.fingerprint) ?? -1;
    const postingCount = (c: Company) => postings.filter((p) => p.companyKey === c.key).length;
    const key = (c: Company) => sort === 'fit' ? fitOf(c) : sort === 'fingerprint' ? fpOf(c) : sort === 'jobs' ? stats.get(c.key)?.jobs ?? 0 : postingCount(c);

    const monitoring = monitoringStatuses(data ?? [], postings, new Date().toISOString());
    const all = (data ?? []).filter((c) => (!minFit || fitOf(c) >= minFit) && (!minFp || fpOf(c) >= minFp));
    const match = (c: Company, f: string) => f === 'Needs board check' ? monitoring.get(c.key)?.needsAttention : matches(c, f);
    const rows = all.filter((c) => match(c, filter))
        .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : key(b) - key(a) || a.name.localeCompare(b.name));
    const pick = (s: string) => set('status', s === 'All' ? null : s);
    const head = (id: SortId, label: string, className?: string) => (
        <th key={id} scope="col" className={className} aria-sort={sort === id ? (id === 'name' ? 'ascending' : 'descending') : undefined}>
            <button type="button" className="th-sort" onClick={() => set('sort', id === 'name' ? null : id)}>{label}{sort === id ? (id === 'name' ? ' ↑' : ' ↓') : ''}</button>
        </th>
    );

    return (
        <>
            <div className="chips">
                {['All', ...STATUSES].map((s) => (
                    <Chip key={s} on={filter === s} onClick={() => pick(s)}>{s}<span className="n">{all.filter((c) => match(c, s)).length}</span></Chip>
                ))}
                <span className="chips-gap" />
                <span className="small muted">Fit</span><Choice label="Minimum best fit" value={params.get('fit') ?? ''} onChange={(v) => set('fit', v || null)} options={MINS} />
                <span className="small muted">Fingerprint</span><Choice label="Minimum fingerprint" value={params.get('fp') ?? ''} onChange={(v) => set('fp', v || null)} options={MINS} />
                <Button type="button" aria-expanded={adding} onClick={() => setAdding((x) => !x)} title="Track a company by name. It starts at Watching and a model fills in its facts.">Add company</Button>
            </div>
            {adding && (
                <InlineForm title="Add a company" onClose={() => setAdding(false)} fields={[{ name: 'company', label: 'Company name', required: true }, { name: 'careersUrl', label: 'Careers page (optional)', type: 'url' }, { name: 'jobsUrl', label: 'Jobs board (optional)', type: 'url' }]}
                    submit={(v) => act({ type: 'addCompany', company: v.company, careersUrl: v.careersUrl, jobsUrl: v.jobsUrl }, `Added ${v.company} to Watching. Looking up its facts takes about 2 minutes.`)} />
            )}
            {rows.length === 0 ? <p className="empty">No companies match these filters.</p> : (
                <div className="table-box">
                    <table className="list">
                        <thead><tr>{head('name', 'Company')}<th scope="col">Stance</th><th scope="col">What they do</th>{SORTS.slice(1).map(([id, label]) => head(id, label))}<th scope="col">Board monitoring</th></tr></thead>
                        <tbody>
                            {rows.map((c) => (
                                <LinkRow key={c.key} to={`/companies/${c.key}`}>
                                    <td><CompanyLink company={c}><strong>{c.name}</strong></CompanyLink></td>
                                    <td className="small nowrap">{c.stance || 'Not placed'}</td>
                                    <td className="small clamp1 clamp1-cell"><RichText text={c.domain} /></td>
                                    <td className="small"><Score score={fitOf(c) < 0 ? null : fitOf(c)} /></td>
                                    <td className="small"><Fingerprint text={c.fingerprint} /></td>
                                    <td className="num">{stats.get(c.key)?.jobs || ''}</td>
                                    <td className="num">{postingCount(c) || ''}</td>
                                    <td className="small">{monitoring.get(c.key)?.text}</td>
                                </LinkRow>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
}
