import { Collapsible } from '@base-ui/react/collapsible';
import { Fragment } from 'react';
import { Link } from 'react-router';
import { useUsage } from '../data';
import { checkedText, leftNow, level, lowest, resetText, sortPlans } from '../usage';

// What is left on each model plan, at the foot of the sidebar: every window as text over a meter of the lowest.
// Phones show each plan's lowest window on one line and open to the full table.
export function UsageStrip() {
    const { data } = useUsage();
    if (!data?.length) return null;
    const now = new Date();
    const plans = sortPlans(data);
    const checked = checkedText(plans, now);
    return (
        <div className="usage" role="region" aria-label="Plan usage">
            <div className="usage-wide">
                <span className="usage-head">Usage left <Link className="usage-link" to="/usage">By task</Link></span>
                {plans.map((p) => (
                    <div key={p.plan} className={`usage-plan usage-${level(lowest(p, now))}`}>
                        <strong className="usage-name">{p.label}</strong>{' '}
                        {p.windows.map((w, i) => {
                            const left = leftNow(w, now);
                            const back = level(left) && resetText(w.resetsAt, now);
                            return <Fragment key={w.name}>{i > 0 && ' · '}<strong>{left}%</strong> {w.name}{back && ` (back ${back})`}</Fragment>;
                        })}
                        <span className="usage-meter" aria-hidden="true"><i style={{ width: `${lowest(p, now)}%` }} /></span>
                    </div>
                ))}
                <span className="usage-checked">{checked}</span>
            </div>
            <Collapsible.Root className="usage-narrow">
                <Collapsible.Trigger className="usage-trigger">
                    {plans.map((p) => <span key={p.plan} className={`usage-${level(lowest(p, now))}`}><strong className="usage-name">{p.label}</strong> <strong>{lowest(p, now)}%</strong></span>)}
                </Collapsible.Trigger>
                <Collapsible.Panel className="usage-panel">
                    {plans.map((p) => (
                        <div key={p.plan} className="usage-row">
                            <strong className={`usage-${level(lowest(p, now))}`}>{p.label}</strong>
                            {p.windows.map((w) => (
                                <span key={w.name} className={`usage-${level(leftNow(w, now))}`}>
                                    {w.name} <strong>{leftNow(w, now)}%</strong>{w.resetsAt && <span className="usage-reset">resets {resetText(w.resetsAt, now)}</span>}
                                </span>
                            ))}
                        </div>
                    ))}
                    <div className="usage-checked">{checked} · % left · <Link className="usage-link" to="/usage">By task</Link></div>
                </Collapsible.Panel>
            </Collapsible.Root>
        </div>
    );
}
