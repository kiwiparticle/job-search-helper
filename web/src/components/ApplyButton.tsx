import { Popover } from '@base-ui/react/popover';
import { useId, useState } from 'react';
import { useAct, useActiveRuns, useActivity, useKits } from '../data';
import type { Company } from '../model';
import { kitStatus } from '../pipeline';
import { ActionButton } from '../toast';
import type { JobRef } from './JobPage';
import { Check, Tip } from './ui';

// The kit action for one job. Apply and Retry kit both send it; `applying` moves the job to Applying.
const kitBody = (company: Company, job: JobRef, pieces: string, note?: string, { applying = true, postingText = '' } = {}) => ({
    type: 'kit', company: company.name, role: job.role, url: job.url, postingId: job.id, pieces, drafter: 'claude', ...(note && { note }),
    ...(postingText && { posting_text: postingText }), ...(applying && { applying: true }),
});

// Where this job's kit stands (pipeline.ts kitStatus), from the kit list, running runs and recent finished ones.
export function useKitStatus(company: string, role: string, postingId: string, kitStartedAt?: string) {
    const { data: kits = [] } = useKits();
    const { data: finished = [] } = useActivity();
    return kitStatus(company, role, postingId, kits, useActiveRuns(), { kitStartedAt, finished });
}

// Apply: pick the kit pieces, then start the kit. The job moves to Applying until Mark applied.
export function ApplyButton({ company, job }: { company: Company; job: JobRef }) {
    const act = useAct();
    const [open, setOpen] = useState(false);
    const [letter, setLetter] = useState(false);
    const [answers, setAnswers] = useState(false);
    const [note, setNote] = useState('');
    const [sending, setSending] = useState(false);
    const id = useId();
    if (!job.url) return <Tip text="Add the posting link first (Actions ▾ → Edit posting link)."><button type="button" className="primary" disabled>Apply</button></Tip>;
    const pieces = ['resume', letter && 'cover-letter', answers && 'answers'].filter(Boolean).join(',');
    // One kit per click: the button stays off while the request is out.
    const send = () => { setSending(true); act(kitBody(company, job, pieces, note.trim()), `Kit started for ${job.role}. It shows under Applying.`).then((ok) => { setSending(false); if (ok) setOpen(false); }); };
    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Tip text="Start the application kit. The job moves to Applying."><Popover.Trigger className="primary" data-key="a">Apply</Popover.Trigger></Tip>
            <Popover.Portal>
                <Popover.Positioner className="pop-pos" sideOffset={6} align="end">
                    <Popover.Popup className="menu apply-pop" aria-label="Apply">
                        <form className="apply-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
                            <Check checked disabled>Resume</Check>
                            <Check checked={letter} onChange={setLetter}>Cover letter</Check>
                            <Check checked={answers} onChange={setAnswers}>Answers</Check>
                            <label htmlFor={id} className="small">Note for the drafter</label>
                            <textarea id={id} value={note} maxLength={2000} rows={3} onChange={(e) => setNote(e.target.value)} />
                            <button type="submit" className="primary" disabled={sending} aria-busy={sending || undefined}>{sending ? 'Starting…' : 'Start kit'}</button>
                        </form>
                    </Popover.Popup>
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
}

// A job with no kit and none drafting: send the kit again (a resume; the pieces of the first try are not kept).
// After a failed run it says so, links the run, and takes the posting's text for when the link couldn't be read.
export function RetryKitButton({ company, job, failedUrl, applying = true }: { company: Company; job: JobRef; failedUrl?: string; applying?: boolean }) {
    const act = useAct();
    const [open, setOpen] = useState(false);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const id = useId();
    const send = () => { setSending(true); act(kitBody(company, job, 'resume', undefined, { applying, postingText: text.trim() }), 'Kit started again.').then((ok) => { setSending(false); if (ok) { setOpen(false); setText(''); } }); };
    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger className={failedUrl ? 'kit-failed' : undefined}>{failedUrl ? 'Kit failed ▾' : 'Retry kit'}</Popover.Trigger>
            <Popover.Portal>
                <Popover.Positioner className="pop-pos" sideOffset={6} align="end">
                    <Popover.Popup className="menu apply-pop" aria-label="Retry kit">
                        <form className="apply-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
                            {failedUrl && <p className="small">The last kit run stopped before drafting, most often because the posting page couldn't be read. <a href={failedUrl} target="_blank" rel="noopener">See why</a></p>}
                            <label htmlFor={id} className="small">Paste the posting text (optional; use it when the link needs a login or blocks readers)</label>
                            <textarea id={id} value={text} maxLength={40000} rows={5} onChange={(e) => setText(e.target.value)} />
                            <button type="submit" className="primary" disabled={sending} aria-busy={sending || undefined}>{sending ? 'Starting…' : 'Retry kit'}</button>
                        </form>
                    </Popover.Popup>
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
}

// Kit status as a chip on New's Applying rows.
export function KitChip({ company, role, postingId, kitStartedAt }: { company: string; role: string; postingId: string; kitStartedAt?: string }) {
    const { state } = useKitStatus(company, role, postingId, kitStartedAt);
    return state === 'drafting' ? <span className="apply-chip small nowrap">Kit drafting…</span>
        : state === 'ready' ? <span className="apply-chip apply-chip-ready small nowrap">Kit ready</span>
        : state === 'failed' ? <span className="apply-chip apply-chip-missing small nowrap">Kit failed</span>
        : <span className="apply-chip apply-chip-missing small nowrap">No kit yet</span>;
}
