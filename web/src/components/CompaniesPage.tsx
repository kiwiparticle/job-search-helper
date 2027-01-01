import { useMemo, useState } from 'react';
import { CompanyLink } from './CompanyLink';
import { Link, useSearchParams } from 'react-router';
import { useAct, useCompanies, useJobs, usePostings } from '../data';
import { CompanyTags, LinkRow } from './Tags';
import { Button, Choice, Loading } from './ui';
import { Fingerprint, Score } from './JobsPage';
import { RichText } from '../text';
import { monitoringStatuses } from '../../../lib/monitoringStatus.js';
import { nowPass } from '../../../lib/newQueue.js';
import { activeApplication, companyFinder } from '../../../lib/tags.js';
import type { Company, Posting } from '../model';
import { fingerprintScore, foundedYear, glassdoorRating, dayText, isOutstanding, lastActivity, shortOwnership, shortSize, sizeCount, eventDay } from '../format';
import { InlineForm } from './CompanyPage';
import { shortVertical, useCompanyFilters, useVertical } from './CompanyFilters';
import { useTable, type Column } from './Columns';

const STATUSES = ['Watching', 'To review', 'Dormant', 'Ruled out', 'Active application', 'Not placed', 'Outstanding', 'Needs board check'];

// One filter chip's test; stance chips match the stance, the last two match what the records say.
const matches = (c: Company, f: string) => f === 'All' ? Boolean(c.stance) || Boolean(activeApplication(c))
    : f === 'Active application' ? Boolean(activeApplication(c))
        : f === 'Outstanding' ? isOutstanding(c) && c.stance !== 'Ruled out'
        : f === 'Not placed' ? !c.stance : c.stance === f;

// Drawing every row of ~2,700 takes ~300 ms a render; the first FIRST rows of the sorted, filtered list cover the use.
const FIRST = 200;
const NONE: Posting[] = []; // a stable empty list keeps the useMemo below from rerunning while postings load

// lastActivity gives a timestamp when the event had one, else a bare date.
const activityDay = (t: string) => eventDay({ date: t.slice(0, 10), at: t.length > 10 ? t : undefined });

export function CompaniesPage() {
    const { data, isPending, isLoadingError: isError } = useCompanies();
    const postings = usePostings().data ?? NONE;
    const [params, setParams] = useSearchParams();
    const { rows: jobs } = useJobs();
    const act = useAct();
    const [adding, setAdding] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const vertical = useVertical();
    // Per-company numbers, worked out once per data change, not on every keystroke or filter pick.
    const { stats, hadOne, postingsOf, monitoring } = useMemo(() => {
        const stats = new Map<string, { fit: number; jobs: number }>();
        for (const { company, posting, entry, closed } of jobs) {
            if (closed) continue;
            const s = stats.get(company.key) ?? { fit: -1, jobs: 0 };
            stats.set(company.key, { fit: Math.max(s.fit, posting.fit ?? -1), jobs: s.jobs + (nowPass(posting) && !entry ? 0 : 1) }); // a lead a later search passed on isn't current, unless saved
        }
        // Companies that ever had a relevant job: a lead, or one the owner saved or applied to. Roles passed from the start don't count.
        const ownerOf = companyFinder(data ?? []);
        const hadOne = new Set<string | undefined>(postings.filter((p) => p.wasLead).map((p) => (ownerOf(p) as Company | undefined)?.key));
        for (const c of data ?? []) if (c.applications.length || Object.values(c.jobs).some((e) => e.state !== 'skipped' || e.fromSaved)) hadOne.add(c.key);
        const postingsOf = new Map<string, Posting[]>();
        for (const p of postings) { const l = postingsOf.get(p.companyKey); if (l) l.push(p); else postingsOf.set(p.companyKey, [p]); }
        return { stats, hadOne, postingsOf, monitoring: monitoringStatuses(data ?? [], postings, new Date().toISOString()) };
    }, [data, postings, jobs]);
    // Best fit and posting count across the company's open jobs (the Jobs page's list).
    const fitOf = (c: Company) => stats.get(c.key)?.fit ?? -1;
    const currentPostings = (c: Company) => stats.get(c.key)?.jobs ?? 0;
    const filters = useCompanyFilters((c) => currentPostings(c) ? 'current' : hadOne.has(c.key) ? 'past' : 'none');
    // Text sorts A→Z, numbers highest first, a blank last either way.
    const columns: Column<Company>[] = [
        { id: 'name', label: 'Company', fixed: true, asc: true, sort: (c) => c.name, cell: (c) => <td><CompanyLink company={c}><strong>{c.name}</strong></CompanyLink> <CompanyTags company={c} postings={postingsOf.get(c.key) ?? NONE} /></td> },
        { id: 'stance', label: 'Stance', asc: true, sort: (c) => c.stance || 'Not placed', cell: (c) => <td className="small nowrap">{c.stance || 'Not placed'}</td> },
        { id: 'domain', label: 'What they do', asc: true, sort: (c) => c.domain || null, cell: (c) => <td className="small clamp1 clamp1-cell"><RichText text={c.domain} /></td> },
        { id: 'fit', label: 'Best fit', sort: (c) => fitOf(c) < 0 ? null : fitOf(c), cell: (c) => <td className="small"><Score score={fitOf(c) < 0 ? null : fitOf(c)} /></td> },
        { id: 'fingerprint', label: 'Fingerprint', sort: (c) => fingerprintScore(c.fingerprint) ?? null, cell: (c) => <td className="small"><Fingerprint text={c.fingerprint} /></td> },
        { id: 'postings', label: 'Postings', sort: (c) => currentPostings(c) || null, cell: (c) => <td className="num">{currentPostings(c) || ''}</td> },
        { id: 'vertical', label: 'Vertical', hide: true, asc: true, sort: (c) => shortVertical(vertical.of(c)) || null, cell: (c) => <td className="small">{shortVertical(vertical.of(c))}</td> },
        { id: 'size', label: 'Size', hide: true, sort: (c) => sizeCount(c.size), cell: (c) => <td className="small nowrap">{shortSize(c.size)}</td> },
        { id: 'founded', label: 'Founded', hide: true, sort: (c) => foundedYear(c.founded), cell: (c) => <td className="num">{foundedYear(c.founded) ?? ''}</td> },
        { id: 'ownership', label: 'Ownership', hide: true, asc: true, sort: (c) => shortOwnership(c.funding) || null, cell: (c) => <td className="small nowrap">{shortOwnership(c.funding)}</td> },
        { id: 'glassdoor', label: 'Glassdoor', hide: true, sort: (c) => glassdoorRating(c.culture), cell: (c) => <td className="num">{glassdoorRating(c.culture)?.toFixed(1) ?? ''}</td> },
        { id: 'activity', label: 'Last activity', hide: true, sort: (c) => lastActivity(c.events) || null, cell: (c) => <td className="small nowrap muted">{dayText(activityDay(lastActivity(c.events)))}</td> },
        { id: 'monitoring', label: 'Board monitoring', asc: true, sort: (c) => monitoring.get(c.key)?.text || null, cell: (c) => <td className="small">{monitoring.get(c.key)?.text}</td> },
    ];
    const table = useTable('companies', columns, 'name');
    if (isPending) return <Loading />;
    if (isError) return <p className="empty" role="alert">Couldn't load. Reload to try again.</p>;

    const set = (name: string, value: string | null) => setParams((p) => { if (value) p.set(name, value); else p.delete(name); return p; }, { replace: true });
    const filter = params.get('status') ?? 'All';

    const all = (data ?? []).filter((c) => filters.test(c, fitOf(c) < 0 ? null : fitOf(c)));
    const match = (c: Company, f: string) => f === 'Needs board check' ? monitoring.get(c.key)?.needsAttention : matches(c, f);
    const rows = table.sort(all.filter((c) => match(c, filter)));

    return (
        <>
            <h1 className="sr-only">Companies</h1>
            <div className="chips">
                {filters.bar}
                <span className="small muted">Show</span><Choice label="Show" value={filter} onChange={(v) => set('status', v === 'All' ? null : v)}
                    options={['All', ...STATUSES].map((s) => ({ value: s, label: `${s} (${all.filter((c) => match(c, s)).length})` }))} />
                <span className="chips-gap" />
                {table.picker}
                <Button type="button" aria-expanded={adding} onClick={() => setAdding((x) => !x)} title="Track a company by name. It starts at Watching and a model fills in its facts.">Add company</Button>
            </div>
            {adding && (
                <InlineForm title="Add a company" onClose={() => setAdding(false)} fields={[{ name: 'company', label: 'Company name', required: true }, { name: 'careersUrl', label: 'Careers page (optional)', type: 'url' }, { name: 'jobsUrl', label: 'Jobs board (optional)', type: 'url' }]}
                    submit={(v) => act({ type: 'addCompany', company: v.company, careersUrl: v.careersUrl, jobsUrl: v.jobsUrl }, `Added ${v.company} to Watching. Looking up its facts takes about 2 minutes.`)} />
            )}
            {rows.length === 0 ? <p className="empty">No companies match these filters.</p> : (
                <div className="table-box">
                    <table className="list cards">
                        <thead>{table.head}</thead>
                        <tbody>
                            {(showAll ? rows : rows.slice(0, FIRST)).map((c) => (
                                <LinkRow key={c.key} to={`/companies/${c.key}`}>{table.cells(c)}</LinkRow>
                            ))}
                        </tbody>
                    </table>
                    {!showAll && rows.length > FIRST && <p className="more-rows"><Button type="button" onClick={() => setShowAll(true)}>Show all {rows.length.toLocaleString('en-US')}</Button></p>}
                </div>
            )}
        </>
    );
}
