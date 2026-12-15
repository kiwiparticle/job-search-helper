import { useMemo, useState } from 'react';
import { CompanyLink } from './CompanyLink';
import { Link, useSearchParams } from 'react-router';
import { useAct, useCompanies, useJobs, usePostings } from '../data';
import { CompanyTags, LinkRow } from './Tags';
import { Button, Choice } from './ui';
import { Fingerprint, Score } from './JobsPage';
import { RichText } from '../text';
import { monitoringStatuses } from '../../../lib/monitoringStatus.js';
import { activeApplication } from '../../../lib/tags.js';
import type { Company, Posting } from '../model';
import { fingerprintScore, isOutstanding } from '../format';
import { InlineForm } from './CompanyPage';
import { useCompanyFilters } from './CompanyFilters';

// Company sorts A→Z; the number columns sort highest first, a blank last.
const SORTS = [['name', 'Company'], ['fit', 'Best fit'], ['fingerprint', 'Fingerprint'], ['jobs', 'Open jobs'], ['postings', 'Postings']] as const;
type SortId = typeof SORTS[number][0];

const STATUSES = ['Watching', 'To review', 'Dormant', 'Ruled out', 'Active application', 'Not placed', 'Outstanding', 'Needs board check'];

// One filter chip's test; stance chips match the stance, the last two match what the records say.
const matches = (c: Company, f: string) => f === 'All' ? Boolean(c.stance) || Boolean(activeApplication(c))
    : f === 'Active application' ? Boolean(activeApplication(c))
        : f === 'Outstanding' ? isOutstanding(c) && c.stance !== 'Ruled out'
        : f === 'Not placed' ? !c.stance : c.stance === f;

// Drawing every row of ~2,700 takes ~300 ms a render; the first FIRST rows of the sorted, filtered list cover the use.
const FIRST = 200;
const NONE: Posting[] = []; // a stable empty list keeps the useMemo below from rerunning while postings load

export function CompaniesPage() {
    const { data, isPending, isError } = useCompanies();
    const postings = usePostings().data ?? NONE;
    const [params, setParams] = useSearchParams();
    const { rows: jobs } = useJobs();
    const act = useAct();
    const [adding, setAdding] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const filters = useCompanyFilters();
    // Per-company numbers, worked out once per data change, not on every keystroke or filter pick.
    const { stats, postingsOf, monitoring } = useMemo(() => {
        const stats = new Map<string, { fit: number; jobs: number }>();
        for (const { company, posting } of jobs) {
            const s = stats.get(company.key) ?? { fit: -1, jobs: 0 };
            stats.set(company.key, { fit: Math.max(s.fit, posting.fit ?? -1), jobs: s.jobs + 1 });
        }
        const postingsOf = new Map<string, Posting[]>();
        for (const p of postings) { const l = postingsOf.get(p.companyKey); if (l) l.push(p); else postingsOf.set(p.companyKey, [p]); }
        return { stats, postingsOf, monitoring: monitoringStatuses(data ?? [], postings, new Date().toISOString()) };
    }, [data, postings, jobs]);
    if (isPending) return <p className="empty">Loading…</p>;
    if (isError) return <p className="empty" role="alert">Couldn't load. Reload to try again.</p>;

    const set = (name: string, value: string | null) => setParams((p) => { if (value) p.set(name, value); else p.delete(name); return p; }, { replace: true });
    const filter = params.get('status') ?? 'All';
    const sort: SortId = SORTS.find(([id]) => id === params.get('sort'))?.[0] ?? 'name';

    // Best fit and count across the company's open jobs (the Jobs page's list).
    const fitOf = (c: Company) => stats.get(c.key)?.fit ?? -1;
    const fpOf = (c: Company) => fingerprintScore(c.fingerprint) ?? -1;
    const postingCount = (c: Company) => postingsOf.get(c.key)?.length ?? 0;
    const key = (c: Company) => sort === 'fit' ? fitOf(c) : sort === 'fingerprint' ? fpOf(c) : sort === 'jobs' ? stats.get(c.key)?.jobs ?? 0 : postingCount(c);

    const all = (data ?? []).filter((c) => filters.test(c, fitOf(c) < 0 ? null : fitOf(c)));
    const match = (c: Company, f: string) => f === 'Needs board check' ? monitoring.get(c.key)?.needsAttention : matches(c, f);
    const rows = all.filter((c) => match(c, filter))
        .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : key(b) - key(a) || a.name.localeCompare(b.name));
    const head = (id: SortId, label: string, className?: string) => (
        <th key={id} scope="col" className={className} aria-sort={sort === id ? (id === 'name' ? 'ascending' : 'descending') : undefined}>
            <button type="button" className="th-sort" onClick={() => set('sort', id === 'name' ? null : id)}>{label}{sort === id ? (id === 'name' ? ' ↑' : ' ↓') : ''}</button>
        </th>
    );

    return (
        <>
            <div className="chips">
                {filters.bar}
                <span className="small muted">Show</span><Choice label="Show" value={filter} onChange={(v) => set('status', v === 'All' ? null : v)}
                    options={['All', ...STATUSES].map((s) => ({ value: s, label: `${s} (${all.filter((c) => match(c, s)).length})` }))} />
                <span className="chips-gap" />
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
                            {(showAll ? rows : rows.slice(0, FIRST)).map((c) => (
                                <LinkRow key={c.key} to={`/companies/${c.key}`}>
                                    <td><CompanyLink company={c}><strong>{c.name}</strong></CompanyLink> <CompanyTags company={c} postings={postingsOf.get(c.key) ?? NONE} /></td>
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
                    {!showAll && rows.length > FIRST && <p className="more-rows"><Button type="button" onClick={() => setShowAll(true)}>Show all {rows.length.toLocaleString('en-US')}</Button></p>}
                </div>
            )}
        </>
    );
}
