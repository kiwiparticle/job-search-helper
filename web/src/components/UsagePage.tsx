import { useModelRuns, type ModelRuns } from '../data';

const LABEL: Record<string, string> = { claude: 'Claude', codex: 'Codex', opencode: 'Local and GLM', agy: 'Gemini' };
const pct = (share: number | null) => (share == null ? '—' : share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`);
const kTokens = (n: number | null) => (n == null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
const minutes = (m: number) => (m < 1 ? '<1 min' : `${Math.round(m)} min`);

function PlanTable({ plan }: { plan: ModelRuns['plans'][number] }) {
    return (
        <div className="section">
            <h3>{LABEL[plan.runner] ?? plan.runner}</h3>
            <div className="table-box">
                <table className="list" aria-label={`${LABEL[plan.runner] ?? plan.runner} usage by task`}>
                    <thead><tr><th scope="col">Task</th><th scope="col" className="usage-num">Share</th><th scope="col" className="usage-num">Runs</th><th scope="col" className="usage-num">Tokens per run</th><th scope="col" className="usage-num">Time per run</th></tr></thead>
                    <tbody>
                        {plan.tasks.map((t) => (
                            <tr key={t.task}>
                                <td>{t.task}</td>
                                <td className="usage-num"><strong>{pct(t.share)}</strong><span className="usage-bar" aria-hidden="true"><i style={{ width: `${(t.share ?? 0) * 100}%` }} /></span></td>
                                <td className="usage-num">{t.runs}</td>
                                <td className="usage-num">{kTokens(t.avgTokens)}</td>
                                <td className="usage-num">{minutes(t.avgMinutes)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="small muted">Share {plan.metric === 'cost' ? 'weighs tokens by price, so cheap cache reads and Haiku helpers count less' : 'is of total tokens'}.</p>
        </div>
    );
}

// What each kind of model run used over the last 30 days, per plan. Linked from the usage strip.
export function UsagePage() {
    const { data, isPending, isLoadingError: isError } = useModelRuns();
    return (
        <>
            <div className="head"><h1>Usage by task</h1><p className="muted">Each plan's model runs over the last 30 days. Task is the prompt, plus the search kind.</p></div>
            {isPending ? <p className="muted">Loading…</p>
                : isError ? <p className="empty">Couldn't load usage.</p>
                : !data.runs ? <p className="empty">No model runs logged yet. Runs log what they used from now on.</p>
                : data.plans.map((p) => <PlanTable key={p.runner} plan={p} />)}
        </>
    );
}
