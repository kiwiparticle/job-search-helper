import { Link } from 'react-router';
import { useAct, useRecoveryStatus } from '../data';
import { ActionButton } from '../toast';

const PHASE = { reviewing: 'Reviewing a batch', continuing: 'Waiting for the next batch', complete: 'Run complete', paused: 'Ready to continue', failed: 'Batch failed — progress saved' };

export function RecoveryProgress({ compact = false }: { compact?: boolean }) {
    const { data, isPending, isError, active } = useRecoveryStatus();
    const act = useAct();
    const p = data?.progress;
    // Only while a recovery is under way or paused: starting one lives on Searches, under Review and recover.
    // A failed load still says so on Status, so it never reads as a finished cleanup.
    if (!active && (!p || p.phase === 'complete') && (compact || !isError)) return null;
    const busy = active || p?.phase === 'reviewing' || p?.phase === 'continuing';
    const title = active && (!p || !['reviewing', 'continuing'].includes(p.phase)) ? 'Queued or preparing a batch' : p ? PHASE[p.phase] : 'Revisit old model decisions';
    const button = p && (p.left > 0 || p.ready > 0) ? 'Continue recovery' : 'Recover overlooked jobs';
    return <section id={compact ? undefined : 'recovery'} className={`recovery-progress ${compact ? 'recovery-compact' : ''}`} aria-label="Recover overlooked jobs">
        <div className="recovery-head"><h2>Recovering overlooked jobs</h2><span className="muted small">{title}</span>{p && <span className="small num">{p.checked} / {p.total}</span>}</div>
        {p && <progress aria-label="Recovery progress" max={Math.max(1, p.total)} value={p.checked} aria-valuenow={p.checked} aria-valuemax={Math.max(1, p.total)} />}
        {compact ? null : isError ? <p role="alert">Couldn't load recovery progress. Reload to try again.</p> : isPending ? <p className="muted small">Loading progress…</p> : p ? <>
            <p>{p.inProgress} in progress · {p.left} left</p>
            <p className="muted small">{p.sessionRecovered ?? p.recovered} recovered this run · {p.blocked} blocked · {p.ready} ready for later</p>
            <p className="muted small">Last saved {new Date(p.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Counts update as each batch starts and finishes.</p>
            {p.message && <p className="muted small">{p.message}</p>}
        </> : <p className="muted small">Revisit model passes and filtered jobs, ten at a time. Each run adds up to ten promising recoveries to New and saves where it stopped.</p>}
        {compact ? <Link to="/status#recovery" className="small">Full progress</Link> : <div className="actions">
            <ActionButton disabled={busy || isPending || isError} confirm="Recover overlooked jobs in batches of ten? This uses model runs, stops after ten recoveries or thirty batches, and preserves your own decisions."
                action={() => act({ type: 'run', workflow: 'recovery' }, 'Recovery queued. Progress appears here as each batch starts and finishes.')}>
                {busy ? 'Recovery running…' : button}
            </ActionButton>
            <Link to="/new" className="small">View recovered jobs in New</Link>
        </div>}
    </section>;
}
