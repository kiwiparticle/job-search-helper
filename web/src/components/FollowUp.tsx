import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { followUpName, useAct, useActiveRuns, useFollowUp } from '../data';
import type { Application, Company } from '../model';
import { dayText } from '../format';
import { localToday } from '../pipeline';
import { ActionButton, useToast } from '../toast';
import { Button, Popup } from './ui';

// Records a follow-up sent today, with Undo. True when it saved.
function useFollowedUp(company: Company, app: Application) {
    const act = useAct();
    const ids = { company: company.name, applicationId: app.id };
    const day = localToday();
    const cleared = app.next?.on && app.next.on <= day ? app.next : undefined;
    return () => act({ type: 'followedUp', ...ids, day }, `${company.name}: Followed up. Reminds you ${app.next?.on && !cleared ? dayText(app.next.on) : 'in a week'}.`,
        { body: { type: 'undoFollowedUp', ...ids, ...(cleared && { next: cleared }) }, done: `${company.name}: Follow-up undone.` });
}

// Gone for the rest of the day once used, so a second click can't count twice.
export function FollowedUpButton({ company, app }: { company: Company; app: Application }) {
    const send = useFollowedUp(company, app);
    if (app.outcome !== 'applied' || app.followUps?.at(-1) === localToday()) return null;
    return <ActionButton title="Record that you followed up today. It reminds you again in a week." action={send}>Followed up</ActionButton>;
}

// "Followed up Dec 30", or "Followed up 2×, last Dec 30".
export const followedUpText = ({ followUps = [] }: Application) =>
    followUps.length ? `Followed up ${followUps.length > 1 ? `${followUps.length}×, last ` : ''}${dayText(followUps.at(-1)!)}` : '';

// Draft follow-up on an open application: who it goes to, the newest drafted email, Copy, and I sent it.
// `button` false hides the button (no follow-up due); the card's menu then opens the popup through `open`/`onOpenChange`.
export function FollowUpButton({ company, app, button = true, open: openProp, onOpenChange }: {
    company: Company; app: Application; button?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
    const [openState, setOpenState] = useState(false);
    const open = openProp ?? openState;
    const setOpen = onOpenChange ?? setOpenState;
    const act = useAct();
    const markSent = useFollowedUp(company, app);
    const client = useQueryClient();
    const toast = useToast();
    const runs = useActiveRuns();
    const draft = useFollowUp(company.name, app.role, app.id, open);
    const [sendTo, setSendTo] = useState(app.sendTo ?? '');
    const [note, setNote] = useState('');
    const [sending, setSending] = useState(false);
    const drafting = runs.some((r) => r.title === `followup ${company.name} | ${app.role}`);
    // A finished run leaves a new file: look again, for this application only.
    const was = useRef(false);
    useEffect(() => {
        if (drafting) setSending(false);
        if (was.current && !drafting) client.invalidateQueries({ queryKey: ['followup', followUpName(company.name, app.role, app.id)] });
        was.current = drafting;
    }, [drafting, client, company.name, app.role, app.id]);
    if (app.outcome !== 'applied') return null;
    const ids = { company: company.name, applicationId: app.id };
    const text = draft.data;
    return (
        <>
            {button && <Button type="button" className="primary" title="Draft a follow-up email for this application." onClick={() => setOpen(true)}>Draft follow-up</Button>}
            <Popup open={open} onOpenChange={setOpen} title={`Follow up: ${company.name}`} className="followup-pop">
                <form className="form followup-to" onSubmit={(e) => { e.preventDefault(); if (sendTo.trim() !== (app.sendTo ?? '')) act({ type: 'setSendTo', ...ids, sendTo: sendTo.trim() }, 'Saved.'); }}>
                    <label>Send to (name or role)
                        <input value={sendTo} maxLength={200} onChange={(e) => setSendTo(e.target.value)} />
                    </label>
                    <div className="row"><button type="submit">Save</button></div>
                </form>
                {text ? <pre className="followup-draft">{text}</pre> : <p className="muted small">{draft.isPending ? 'Loading…' : 'No draft yet.'}</p>}
                <div className="form">
                    <label>Note for the draft (optional)
                        <textarea value={note} maxLength={2000} rows={2} placeholder="Something to mention, like who you talked to" onChange={(e) => setNote(e.target.value)} />
                    </label>
                </div>
                <div className="row followup-actions">
                    <Button type="button" disabled={drafting || sending} onClick={async () => {
                        setSending(true);
                        // GitHub takes a few seconds to list the run: stay disabled until it shows, so a second click can't start another.
                        if (!(await act({ type: 'followup', ...ids, ...(note.trim() && { note: note.trim() }) }, 'Drafting a follow-up. It shows here in a few minutes.'))) setSending(false);
                    }}>
                        {drafting || sending ? 'Drafting…' : text ? 'Draft again' : 'Draft it'}
                    </Button>
                    {text && <Button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast("Couldn't copy. Select the text instead."))}>Copy</Button>}
                    {text && <Button type="button" onClick={async () => { if (await markSent()) setOpen(false); }}>I sent it</Button>}
                </div>
            </Popup>
        </>
    );
}
