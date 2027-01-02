import { useRef, useState } from 'react';
import type { ActionDef } from '../actions';
import type { Company, Posting } from '../model';
import { ActionModal } from './ActionModal';
import { Tip } from './ui';
import { postingsOf } from '../../../lib/tags.js';

// Skip or Save one role in the same dialog as Rule out: a reason chip sends at once, or type why (optional) and confirm.
// Reasons feed the tune run.
type DecideKind = 'skip' | 'save';

// The Skip or Save dialog's action, also opened from the New list's right-click menu.
export function decideDef(kind: DecideKind, body: Record<string, unknown>, done: string, title: string): ActionDef {
    const verb = kind === 'skip' ? 'Skip' : 'Save';
    return {
        id: `${kind}Job`, label: verb, tip: title, items: ['job'], plain: kind === 'skip',
        title: () => `${verb} ${String(body.role ?? 'this job')}`,
        params: [{ kind: 'reasons', name: 'reason', list: kind, into: 'note' }, { kind: 'textarea', name: 'note', label: 'Why? (optional)', max: 120 }],
        submit: `${verb} job`,
        body: (_c, v) => ({ type: `${kind}Job`, ...body, ...(v.note && { reason: v.note }) }),
        done: () => done,
    };
}

// What Skip's toast says. A second posting of the same role leaves with the first (jobEntry matches by lead key), so say so.
export function skipDone(company: Company, job: { leadKey: string; role: string }, postings: Posting[]) {
    const n = postingsOf(postings)(company).filter((p) => p.leadKey === job.leadKey && p.posted !== 'no' && (p.wasLead || p.modelSays === '')).length;
    return `Skipped ${job.role} at ${company.name}${n > 1 ? ` (${n} postings)` : ''}.`;
}

export function Decide({ kind, body, done, title, className, hotkey, children }: {
    kind: DecideKind; body: Record<string, unknown>; done: string; title: string; className?: string; hotkey?: string; children: string;
}) {
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const def = decideDef(kind, body, done, title);
    return (
        <>
            <Tip text={title}><button ref={trigger} type="button" className={className} data-key={hotkey} onClick={() => setOpen(true)}>{children}</button></Tip>
            {open && <ActionModal def={def} ctx={{ company: String(body.company ?? '') }} finalFocus={trigger} onClose={() => setOpen(false)} />}
        </>
    );
}
