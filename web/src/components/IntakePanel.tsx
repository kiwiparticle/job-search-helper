import { useQuery } from '@tanstack/react-query';
import { PostingLink } from '../text';
import { ReviewJobButton } from './ReviewJobButton';
import { Fold } from './ui';

type Intake = {
    sources: { name: string; status: string; received: number; accepted?: number; rejected?: number; duplicates?: number }[];
    rejected: { company: string; title: string; url: string; source: string; reason: string }[];
    counts: Record<string, number>; truncated: boolean;
};
type Audit = { run: string; at: string; intake: Intake };

export function IntakePanel() {
    const { data, isPending, isLoadingError: isError } = useQuery({ queryKey: ['intake'], queryFn: async (): Promise<{ runs: Audit[]; more: boolean }> => {
        const response = await fetch('/api/intake');
        if (!response.ok) throw new Error('intake unavailable');
        return response.json();
    }, staleTime: 30000 });
    if (isPending) return <p className="empty">Loading intake records…</p>;
    if (isError) return <p className="empty" role="alert">Couldn't load intake records. Reload to try again.</p>;
    return <>
        <p className="muted small">What the scripts checked and rejected before full analysis. These records don't add jobs to New. Source failures remain visible even when they found no roles.</p>
        {!data?.runs.length && <p className="empty">No intake records yet. New sweeps will record their sources and early rejections here.</p>}
        {data?.runs.map(({ run, at, intake }) => <section key={run} className="status-section">
            <h2>{new Date(at).toLocaleString()}</h2>
            <p className="muted small">{intake.counts.received ?? 0} received · {intake.counts.accepted ?? 0} new roles · {intake.counts.duplicates ?? 0} duplicates · {intake.counts.rejected ?? 0} rejected · {intake.counts.invalid ?? 0} incomplete listings · <strong>{intake.counts.failed ?? 0} failed sources · {intake.counts.partial ?? 0} partial sources</strong></p>
            <div className="table-box"><table className="list">
                <thead><tr><th scope="col">Source</th><th scope="col">Status</th><th scope="col">Received</th><th scope="col">Rejected</th></tr></thead>
                <tbody>{[...intake.sources].sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed')).map((s, i) => <tr key={`${s.name}:${i}`}><td>{s.name}</td><td>{s.status === 'completed' ? 'checked' : <strong>{s.status}</strong>}</td><td>{s.received}</td><td>{s.rejected ?? 0}</td></tr>)}</tbody>
            </table></div>
            {intake.truncated && <p className="muted small">Only a sample of rejected listings is shown. Counts include every recorded rejection.</p>}
            <Fold title={`Rejected listings (${intake.rejected.length})`}>
                <div className="table-box"><table className="list">
                    <thead><tr><th scope="col">Company and role</th><th scope="col">Source</th><th scope="col">Reason</th><th scope="col">Action</th></tr></thead>
                    <tbody>{intake.rejected.map((r, i) => <tr key={`${r.url}:${i}`}><td><strong>{r.title}</strong> <PostingLink url={r.url} /><div className="muted small">{r.company}</div></td><td>{r.source}</td><td>{r.reason}</td><td><ReviewJobButton company={r.company} role={r.title} url={r.url} /></td></tr>)}</tbody>
                </table></div>
            </Fold>
        </section>)}
        {data?.more && <p className="muted small">Showing the latest five sweeps. Older runs are outside this view.</p>}
    </>;
}
