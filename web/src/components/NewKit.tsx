import { useId, useState } from 'react';
import { useAct } from '../data';
import { useModels } from '../models';
import { useAction, useToast } from '../toast';
import { Check, Choice, Fold, Popup } from './ui';

export type Pending = { company: string; role: string };
type KitJob = Pending & { url?: string; postingId: string };
type Props = { job?: KitJob; onStarted?: (kit: Pending) => void };

// New kit in a popup. With `job`, its company, role and link are already known, so the form doesn't ask for them.
export function NewKitPopup({ open, onOpenChange, job, onStarted }: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
    return (
        <Popup open={open} onOpenChange={onOpenChange} title={job ? `Application kit: ${job.role}` : 'New application kit'}>
            <NewKitForm job={job} onStarted={(kit) => { onOpenChange(false); onStarted?.(kit); }} onCancel={() => onOpenChange(false)} />
        </Popup>
    );
}

function NewKitForm({ job, onStarted, onCancel }: Props & { onCancel: () => void }) {
    const toast = useToast();
    const act = useAct();
    const { busy, run } = useAction();
    const id = useId();
    const [f, setF] = useState({ company: job?.company ?? '', role: job?.role ?? '', url: job?.url ?? '', posting_text: '', drafter: 'claude', note: '' });
    const [pieces, setPieces] = useState(['resume']);
    // Kits run on Claude and Codex only. One turned off drops out, and the other drafts with no critique.
    const { allowed } = useModels();
    const drafters = [['claude', 'Claude', 'codex', 'Codex'], ['codex', 'Codex', 'claude', 'Claude']].filter(([m]) => allowed(m))
        .map(([m, name, other, otherName]) => ({ value: m, label: allowed(other) ? `${name} drafts, ${otherName} reviews` : `${name} drafts, no review` }));
    const drafter = drafters.some((d) => d.value === f.drafter) ? f.drafter : drafters[0]?.value ?? 'claude';
    const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
    const toggle = (p: string) => setPieces((x) => (x.includes(p) ? x.filter((y) => y !== p) : [...x, p]));
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pieces.length) { toast('Pick at least one piece.'); return; }
        if (!f.url && !f.posting_text.trim()) { toast('Add the posting link or paste its text.'); return; }
        const body = { type: 'kit', company: f.company.trim(), role: f.role.trim(), url: f.url.trim(), posting_text: f.posting_text.trim(), pieces: pieces.join(','), drafter, note: f.note.trim() };
        // A kit started from a job carries its posting id; one started from Kits has none and saves no job.
        let started = false;
        await run(async () => { started = await act({ ...body, ...(job && { postingId: job.postingId }) }, `Kit started for ${body.role}. Progress shows at the top.`); });
        if (started) onStarted?.({ company: body.company, role: body.role });
    };
    const field = (k: keyof typeof f, label: string, el: React.ReactElement) => <label htmlFor={`${id}-${k}`}>{label}{el}</label>;
    const paste = (label: string) => field('posting_text', label, <textarea id={`${id}-posting_text`} rows={5} value={f.posting_text} onChange={set('posting_text')} />);
    return (
        <form className="form" onSubmit={submit}>
            {!job && (
                <>
                    {field('company', 'Company', <input id={`${id}-company`} required value={f.company} onChange={set('company')} />)}
                    {field('role', 'Role', <input id={`${id}-role`} required value={f.role} onChange={set('role')} />)}
                    {field('url', 'Posting link', <input id={`${id}-url`} type="url" value={f.url} onChange={set('url')} />)}
                    {paste('Or paste the posting, if the link needs a login')}
                </>
            )}
            {job && !job.url && paste('Paste the posting (this job has no link)')}
            <fieldset>
                <legend>Pieces</legend>
                <div className="row">
                    {([['resume', 'Resume'], ['cover-letter', 'Cover letter'], ['answers', 'Form answers']] as const).map(([v, label]) => (
                        <Check key={v} checked={pieces.includes(v)} onChange={() => toggle(v)}>{label}</Check>
                    ))}
                </div>
            </fieldset>
            {field('drafter', 'Who drafts', (
                <Choice label="Who drafts" value={drafter} onChange={(v) => setF({ ...f, drafter: v })} options={drafters} />
            ))}
            {field('note', 'Note for the drafter (optional)', <textarea id={`${id}-note`} rows={2} value={f.note} onChange={set('note')} />)}
            {job?.url && <Fold title="Paste the posting, if its link needs a login">{paste('Posting text')}</Fold>}
            <div className="row">
                <button type="submit" className="primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Starting…' : 'Start kit'}</button>
                <button type="button" className="link" onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}
