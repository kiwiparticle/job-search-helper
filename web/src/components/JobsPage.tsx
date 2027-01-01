import { CompanyLink } from './CompanyLink';
import { Link, useSearchParams } from 'react-router';
import { useFloor, useJobs, useKits } from '../data';
import { belowFloor, companyLine, fingerprintConfidence, fingerprintScore, fingerprintText, payRange, rowStamp, FIT_LABEL, fitIndex } from '../format';
import { Tip, Loading } from './ui';
import { PostingLink, Pay } from '../text';
import { Chip, JobTags, LinkRow, PostedNote } from './Tags';
import { applicationFor } from '../../../lib/tags.js';
import { useCompanyFilters } from './CompanyFilters';
import { useTable, type Column } from './Columns';

const FILTERS = [['all', 'All'], ['saved', 'Saved'], ['unsaved', 'Not saved'], ['closed', 'Closed']] as const;

// A 1-5 score as five marks: bars for fit (with its bucket word when `word`), squares for a fingerprint.
export const Score = ({ score, square, word }: { score: number | null | undefined; square?: boolean; word?: boolean }) => score == null ? <span className="muted">—</span> : (
    <span className="nowrap">
        <span className={square ? 'pips sq' : `pips pips-${score}`} role="img" aria-label={`${score} of 5`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= score ? 'on' : undefined} />)}</span>
        {word && <span className="pips-word">{FIT_LABEL[fitIndex(score)].replace(' fit', '')}</span>}
    </span>
);

// The company's fingerprint score; * when it isn't backed by solid evidence. The tip has the write-up.
export function Fingerprint({ text }: { text?: string }) {
    if (!text) return <span className="muted">—</span>;
    const score = fingerprintScore(text);
    return <Tip text={fingerprintText(text)}><span tabIndex={0}><Score score={score} square />{score !== null && fingerprintConfidence(text) !== 'solid' && <span className="muted" aria-label="not solid evidence">*</span>}</span></Tip>;
}

const isSaved = (entry?: { state: string }) => entry?.state === 'saved' || entry?.state === 'applying';


export function JobsPage() {
    const { rows: open, isPending, isError } = useJobs();
    const floor = useFloor();
    const { data: kits = [] } = useKits();
    const [params, setParams] = useSearchParams();
    const filters = useCompanyFilters();
    const filter = FILTERS.find(([id]) => id === params.get('show'))?.[0] ?? 'all';
    const set = (name: string, value: string | null) => setParams((p) => { if (value) p.set(name, value); else p.delete(name); return p; }, { replace: true });

    type Row = typeof open[number];
    // Pay sorts by the low end, estimates included. Status ranks by how far along: applied, applying, saved, kit started, nothing.
    const status = ({ company, posting: p, entry }: Row) => applicationFor(company, p)?.outcome === 'applied' ? 4
        : entry?.state === 'applying' ? 3 : entry?.state === 'saved' ? 2
            : kits.some((k) => k.meta.postingId === p.id) ? 1 : 0;
    const columns: Column<Row>[] = [
        { id: 'job', label: 'Job', fixed: true, asc: true, sort: ({ posting: p }) => p.role, cell: ({ company, posting: p }) => <td className="job-cell"><Link to={`/jobs/${p.id}`}><strong>{p.role}</strong></Link> <PostingLink url={p.url} /><div className="co muted"><CompanyLink company={company} />{companyLine(company) && <span className="meta small">{companyLine(company)}</span>}<PostedNote posting={p} /></div></td> },
        { id: 'pay', label: 'Pay', sort: ({ posting: p }) => payRange(p)?.min ?? null, cell: ({ posting: p }) => <td className={belowFloor(p, floor) ? 'c-pay small nowrap low' : 'c-pay small nowrap'}><Pay posting={p} /></td> },
        { id: 'fit', label: 'Fit', sort: ({ posting: p }) => p.fit ?? null, cell: ({ posting: p }) => <td className="small"><Score score={p.fit} word /></td> },
        { id: 'fingerprint', label: 'Fingerprint', sort: ({ company }) => fingerprintScore(company.fingerprint) ?? null, cell: ({ company }) => <td className="small"><Fingerprint text={company.fingerprint} /></td> },
        { id: 'status', label: 'Status', sort: status, cell: ({ company, posting: p }) => <td className="small"><JobTags company={company} posting={p} kits={kits} /></td> },
        { id: 'new', label: 'Added', sort: ({ posting: p }) => p.firstRun || null, cell: ({ posting: p }) => <td className="small nowrap muted">{rowStamp(p.firstRun)}</td> },
    ];
    const table = useTable('jobs', columns, 'pay');

    if (isPending) return <Loading />;
    if (isError) return <p className="empty" role="alert">Couldn't load this. Reload to try again.</p>;

    const matching = open.filter(({ company, posting }) => filters.test(company, posting.fit, posting.role));
    // Closed jobs show only under their own chip.
    const inFilter = (id: string, { entry, closed }: Row) => id === 'closed' ? closed : !closed && (id === 'all' || (id === 'saved') === isSaved(entry));
    const shown = table.sort(matching.filter((r) => inFilter(filter, r)));

    return (
        <>
            <h1 className="sr-only">Jobs</h1>
            <div className="chips">
                {FILTERS.map(([id, label]) => <Chip key={id} on={filter === id} onClick={() => set('show', id === 'all' ? null : id)}>{label}<span className="n">{matching.filter((r) => inFilter(id, r)).length}</span></Chip>)}
                {filters.bar}
                <span className="chips-gap" />
                <span className="col-picker">{table.picker}</span>
            </div>
            {open.length === 0 ? <p className="empty">No open jobs yet. They appear after a search run finds a lead.</p>
                : shown.length === 0 ? <p className="empty">No jobs match this filter.</p> : (
                    <div className="table-box">
                        <table className="list cards">
                            <thead>{table.head}</thead>
                            <tbody>
                                {shown.map((row) => (
                                    <LinkRow key={row.posting.id} to={`/jobs/${row.posting.id}`}>{table.cells(row)}</LinkRow>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
        </>
    );
}
