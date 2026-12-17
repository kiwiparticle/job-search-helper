import { Fragment } from 'react';
import { Link } from 'react-router';
import { useUsage } from '../data';
import { checkedText, leftNow, level, lowest, resetText, sortPlans } from '../usage';

// What is left on each model plan, at the foot of the sidebar (in the More sheet on phones): every window as text over a meter of the lowest.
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
        </div>
    );
}
