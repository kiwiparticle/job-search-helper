import { useQuery } from '@tanstack/react-query';
import { sourceStats } from '../../../lib/sourceStats.js';
import { useCompanies, usePostings } from '../data';

type Source = { name: string; kind: string; status: string; board?: string };

// What each feed, board kind and AI run type found in 30 days. Last sweep comes from the newest sweep's intake,
// the same query the Passed page's Intake view uses.
export function SourcesTable() {
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const { data: intake } = useQuery({
        queryKey: ['intake'],
        queryFn: async (): Promise<{ runs: { intake: { sources: Source[] } }[] }> => {
            const response = await fetch('/api/intake');
            if (!response.ok) throw new Error('intake unavailable');
            return response.json();
        },
    });
    const rows = sourceStats({ companies, postings, intake: intake?.runs?.[0]?.intake, now: new Date().toISOString() });
    return (
        <section className="search-group sources" aria-labelledby="sources-head">
            <h2 id="sources-head">Sources <span className="muted small">last 30 days</span></h2>
            <div className="table-box">
                <table className="list" aria-label="Sources">
                    <thead><tr>{['Source', 'Last sweep', 'Found', 'Kept by triage', 'Fit 4+', 'Saved', 'Applied'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                    <tbody>
                        {rows.map((r) => (
                            <tr key={r.source}>
                                <td>{r.source}</td>
                                <td className={`small${/failed/.test(r.lastSweep ?? '') ? ' src-failed' : ''}`}>{r.lastSweep ?? '—'}</td>
                                {[r.found, r.kept, r.fit4, r.saved, r.applied].map((n, i) => <td key={i} className="num">{n}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
