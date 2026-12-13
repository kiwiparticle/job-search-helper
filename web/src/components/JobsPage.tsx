import { CompanyLink } from './CompanyLink';
import { Link, useSearchParams } from 'react-router';
import { useFloor, useJobs, useKits } from '../data';
import { belowFloor, companyLine, fingerprintScore, payRange, rowStamp, weakEvidence, FIT_LABEL, fitIndex } from '../format';
import { Tip } from './ui';
import { Decide } from './Decide';
import { PostingLink, Pay } from '../text';
import { Chip, JobTags, LinkRow, PostedNote } from './Tags';
import { applicationFor } from '../../../lib/tags.js';
import { useCompanyFilters } from './CompanyFilters';

const FILTERS = [['all', 'All'], ['saved', 'Saved'], ['unsaved', 'Not saved']] as const;

// A 1-5 score as five marks: bars for fit (with its bucket word when `word`), squares for a fingerprint.
export const Score = ({ score, square, word }: { score: number | null | undefined; square?: boolean; word?: boolean }) => score == null ? <span className="muted">—</span> : (
    <span className="nowrap">
        <span className={square ? 'pips sq' : 'pips'} role="img" aria-label={`${score} of 5`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= score ? 'on' : undefined} />)}</span>
        {word && <span className="pips-word">{FIT_LABEL[fitIndex(score)].replace(' fit', '')}</span>}
    </span>
);

// The company's fingerprint score; * when the model hedged it (thin, mixed, unverified…). The tip has the write-up.
export function Fingerprint({ text }: { text?: string }) {
    if (!text) return <span className="muted">—</span>;
    return <Tip text={text}><span tabIndex={0}><Score score={fingerprintScore(text)} square />{weakEvidence(text) && <span className="muted" aria-label="thin evidence">*</span>}</span></Tip>;
}

const isSaved = (entry?: { state: string }) => entry?.state === 'saved' || entry?.state === 'applying';

// Every column but Job sorts, highest first; a blank sorts last.
const SORTS = [['pay', 'Pay'], ['fit', 'Fit'], ['fingerprint', 'Fingerprint'], ['status', 'Status'], ['new', 'Added']] as const;
type SortId = typeof SORTS[number][0];

export function JobsPage() {
    const { rows: open, isPending, isError } = useJobs();
    const floor = useFloor();
    const { data: kits = [] } = useKits();
    const [params, setParams] = useSearchParams();
    const filters = useCompanyFilters();
    const filter = FILTERS.find(([id]) => id === params.get('show'))?.[0] ?? 'all';
    const sort: SortId = SORTS.find(([id]) => id === params.get('sort'))?.[0] ?? 'pay';
    const set = (name: string, value: string | null) => setParams((p) => { if (value) p.set(name, value); else p.delete(name); return p; }, { replace: true });

    // Pay sorts by the low end, estimates included. Status ranks by how far along: applied, applying, saved, kit started, nothing.
    const key = ({ company, posting: p, entry }: typeof open[number]) =>
        sort === 'pay' ? payRange(p)?.min ?? -1
            : sort === 'fit' ? p.fit ?? -1
                : sort === 'fingerprint' ? fingerprintScore(company.fingerprint) ?? -1
                    : applicationFor(company, p)?.outcome === 'applied' ? 4
                        : entry?.state === 'applying' ? 3 : entry?.state === 'saved' ? 2
                            : kits.some((k) => k.meta.postingId === p.id) ? 1 : 0;

    if (isPending) return <p className="empty">Loading…</p>;
    if (isError) return <p className="empty" role="alert">Couldn't load this. Reload to try again.</p>;

    const matching = open.filter(({ company, posting }) => filters.test(company, posting.fit, posting.role));
    const shown = matching
        .filter(({ entry }) => filter === 'all' || (filter === 'saved') === isSaved(entry))
        .sort((a, b) => sort === 'new' ? b.posting.firstRun.localeCompare(a.posting.firstRun) : key(b) - key(a));
    const head = (id: SortId, label: string) => (
        <th key={id} scope="col" aria-sort={sort === id ? 'descending' : undefined}>
            <button type="button" className="th-sort" onClick={() => set('sort', id === 'pay' ? null : id)}>{label}{sort === id ? ' ↓' : ''}</button>
        </th>
    );

    return (
        <>
            <div className="chips">
                {FILTERS.map(([id, label]) => <Chip key={id} on={filter === id} onClick={() => set('show', id === 'all' ? null : id)}>{label}<span className="n">{matching.filter(({ entry }) => id === 'all' || (id === 'saved') === isSaved(entry)).length}</span></Chip>)}
                {filters.bar}
            </div>
            {open.length === 0 ? <p className="empty">No open jobs yet. They appear after a search run finds a lead.</p>
                : shown.length === 0 ? <p className="empty">No jobs match this filter.</p> : (
                    <div className="table-box">
                        <table className="list">
                            <thead><tr><th scope="col">Job</th>{SORTS.map(([id, label]) => head(id, label))}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                            <tbody>
                                {shown.map(({ company, posting: p }) => (
                                    <LinkRow key={p.id} to={`/jobs/${p.id}`}>
                                        <td className="job-cell"><Link to={`/jobs/${p.id}`}><strong>{p.role}</strong></Link> <PostingLink url={p.url} /><div className="co muted"><CompanyLink company={company} />{companyLine(company) && <span className="meta small">{companyLine(company)}</span>}<PostedNote posting={p} /></div></td>
                                        <td className={belowFloor(p, floor) ? 'small nowrap low' : 'small nowrap'}><Pay posting={p} /></td>
                                        <td className="small"><Score score={p.fit} word /></td>
                                        <td className="small"><Fingerprint text={company.fingerprint} /></td>
                                        <td className="small"><JobTags company={company} posting={p} kits={kits} /></td>
                                        <td className="small nowrap muted">{rowStamp(p.firstRun)}</td>
                                        {/* stopPropagation: popover clicks bubble through the portal to the row and would open the job. */}
                                        <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                                            <Decide kind="skip" body={{ company: company.name, postingId: p.id, leadKey: p.leadKey, role: p.role, url: p.url }} done={`Skipped ${p.role} at ${company.name}.`} title="Hide this one role. The company stays tracked.">Skip</Decide>
                                        </td>
                                    </LinkRow>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
        </>
    );
}
