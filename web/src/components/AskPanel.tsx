import { Collapsible } from '@base-ui/react/collapsible';
import { Fold } from './ui';
import { OpenAction } from './OpenAction';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ASK } from '../actions';
import { RECORDS, useWorking } from '../data';
import { MarkdownText } from '../text';
import { useToast } from '../toast';
import { useModels } from '../models';
import { GENERAL } from '../../../lib/ask.js';
import { whenText } from '../format';

type Message = { by: string; text: string; failed?: boolean; about?: string; at?: string };

async function getThread(company: string): Promise<Message[]> {
    const res = await fetch(`/api/thread?company=${encodeURIComponent(company)}`);
    if (!res.ok) throw new Error(`Couldn't load the conversation (${res.status}).`);
    return (await res.json()).messages;
}

// Each question with the answers that follow it. Answers before any question (none expected) get a group with no question.
function exchanges(messages: Message[]) {
    const out: { i: number; q?: Message; answers: Message[] }[] = [];
    messages.forEach((m, i) => {
        if (m.by === 'owner') out.push({ i, q: m, answers: [] });
        else if (!out.length) out.push({ i, answers: [m] });
        else out[out.length - 1].answers.push(m);
    });
    return out;
}

// The per-company conversation: thread, proposals, and the Ask button. `open` drops the fold (the job pane's Ask tab holds nothing else).
// With a job (postingId, role) or a kit, new questions are about that job: the model also gets its posting, write-up and kit.
// `folded` starts every exchange closed (the kit page, where the pieces matter more than the thread).
export function AskPanel({ company, open, folded, postingId, role, kit }: { company: string; open?: boolean; folded?: boolean; postingId?: string; role?: string; kit?: string }) {
    const toast = useToast();
    const client = useQueryClient();
    const [messages, setMessages] = useState<Message[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    // The question just sent: the run saves it with its answers, so until then the thread doesn't have it.
    const [pending, setPending] = useState<Message | null>(null);
    const name = company === GENERAL ? 'the search' : company;
    const asking = useWorking(company).some((l) => l.startsWith('Answering a question'));
    const { label } = useModels();
    const count = useRef<number | null>(null); // null until the thread has loaded
    count.current = messages ? messages.length : null;

    const refresh = useCallback(async () => {
        try { setMessages(await getThread(company)); setError(null); } catch (e) { setError((e as Error).message); }
    }, [company]);
    const was = useRef(false);
    useEffect(() => { was.current = false; setMessages(null); setError(null); setPending(null); refresh(); }, [refresh]);

    // The ask run ends: re-fetch, and say so only when an answer actually arrived.
    // Drop the result only if the company changed: toast's identity changes on unrelated renders, and a cleanup flag tied to it dropped every answer.
    const shown = useRef(company);
    shown.current = company;
    useEffect(() => {
        const live = () => shown.current === company;
        if (was.current && !asking) {
            const before = count.current;
            getThread(company).then((t) => {
                if (!live()) return;
                setPending(null);
                setMessages(t);
                setError(null);
                if (before !== null && t.length > before) { toast(`Answer in for ${name}.`); client.invalidateQueries({ queryKey: RECORDS }); }
            }).catch(() => live() && setPending(null));
        }
        was.current = asking;
    }, [asking, company, toast, client]);

    // An answer: the model's name as a small header, the text under it.
    const answer = (m: Message, key: number) => (
        <div key={key} className={`answer${m.failed ? ' answer-failed' : ''}`}>
            <p className={`answer-by mark ${m.by}`}>{label(m.by)}</p>
            <MarkdownText text={m.text} />
        </div>
    );
    const ask = <OpenAction def={ASK} ctx={{ company, postingId, role, kit }} className={kit ? undefined : 'primary'} onDone={(v) => setPending({ by: 'owner', text: v.question, at: new Date().toISOString() })}>{postingId || kit ? 'Ask about this job' : 'Ask a question'}</OpenAction>;

    const body = (
        <>
            {ask}
            <div className="thread">
                {pending && (
                    <div className="exchange exchange-pending" role="status">
                        <div className="exchange-head">
                            <span className="exchange-q">{pending.text}</span>
                            <span className="exchange-meta"><span className="pulse" aria-hidden="true" />{asking ? 'Answering' : 'Starting'}… answers take a few minutes</span>
                        </div>
                    </div>
                )}
                {error ? <p className="meta">{error}</p>
                    : !messages ? <p className="meta">Loading…</p>
                        : !messages.length ? !pending && <p className="meta">{postingId || kit ? 'No questions yet. Ask whether it’s ready to send, or anything else.' : `No questions about ${name} yet. Ask one above.`}</p>
                            // Newest first; only the newest starts open, unless folded. The question is the header, click it to fold.
                            : exchanges(messages).reverse().map((x, n) => x.q
                                ? <Collapsible.Root key={x.i} className="exchange" defaultOpen={!folded && n === 0}>
                                    <Collapsible.Trigger className="exchange-toggle">
                                        <span className="exchange-q">{x.q.text}</span>
                                        <span className="exchange-meta">
                                            {[x.q.at && whenText(new Date(x.q.at)), x.q.about && `about ${x.q.about}`, x.answers.length ? `${x.answers.length} ${x.answers.length === 1 ? 'answer' : 'answers'}` : 'waiting for answers'].filter(Boolean).join(' · ')}
                                        </span>
                                    </Collapsible.Trigger>
                                    <Collapsible.Panel className="exchange-body">{x.answers.map(answer)}</Collapsible.Panel>
                                </Collapsible.Root>
                                : <div key={x.i} className="exchange"><div className="exchange-body">{x.answers.map(answer)}</div></div>)}
            </div>
        </>
    );
    if (open) return <section className="ask" aria-label={`Questions about ${name}`}>{body}</section>;
    return <Fold className="ask" heading="h3" label={`Questions about ${name}`} title={`Conversation${messages?.length ? ` (${messages.length})` : ''}`}>{body}</Fold>;
}

// Questions about the whole search, not one company: the general thread (More ▸ Ask).
export function AskPage() {
    return (
        <main className="page">
            <div className="head"><h1>Ask</h1><p className="muted">Questions about the whole search: priorities, strategy, how it's going. The models see your saved jobs, applications and the rest of the app's data. For one company, ask on its page.</p></div>
            <AskPanel company={GENERAL} open />
        </main>
    );
}
