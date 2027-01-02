import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { apiBlob, apiText, kitFileUrl, notFound } from '../api';
import { describeRun, getApi, type KitRow, useAct, useActiveRuns, useCompanies, usePostings, useSupplement, useWorking } from '../data';
import { whenText } from '../format';
import type { Company, SupplementEntry } from '../model';
import { OpenAction } from './OpenAction';
import { AskPanel } from './AskPanel';
import { KIT_REVIEW, MARK_APPLIED, REOPEN_APPLICATION, kitAdd, kitRevise, kitReviseAll } from '../actions';
import type { Ctx } from '../actions';
import { CompanyLink } from './CompanyLink';
import { Working } from './CompanyPage';
import { NextStep } from './ApplicationsPage';
import { FollowedUpButton } from './FollowUp';
import { useWriteUp } from './JobPage';
import { NewKitPopup, type Pending } from './NewKit';
import { PostingLink, RichText } from '../text';
import { ActionButton, useAction, useToast } from '../toast';
import { LinkRow } from './Tags';
import { Button, Check, Choice, Fold, Tip } from './ui';
import { Decide } from './Decide';
import { useModels } from '../models';
import { findCompany } from '../../../lib/companies.js';
import { NONE, readQuestion } from '../../../lib/kitReview.js';

type Meta = { company?: string; role?: string; url?: string; pieces?: string; drafter?: string; postingId?: string; startedAt?: string };
type KitResult = {
    drafter?: string; reviewer?: string; rounds?: number;
    reviews?: { model: string; at: string }[];
    truth?: string[];
    questions?: Question[];
    keywords?: { term: string; state: string }[];
    readyAt?: string;
    ownerNotes?: { piece: string; note: string; at: string }[];
    changes?: Change[];
};
// kind: how the owner answers (lib/kitReview.js readQuestion). A critique's kit.json isn't checked, so the page checks again.
type Question = { question: string; why?: string; kind?: string; options?: unknown; followUps?: unknown };
type Change = { change: string; piece: 'resume' | 'cover-letter'; model?: string; blocker?: boolean };
type Decisions = Record<string, 'yes' | 'no'>;

// Yes and no on the latest review's suggested changes. Kept in this browser until the next review replaces the changes.
function useDecisions(key: string): [Decisions, (change: string, v: 'yes' | 'no') => void] {
    const [all, setAll] = useState<Decisions>({});
    useEffect(() => { try { setAll(JSON.parse(localStorage.getItem(key) ?? '{}')); } catch { setAll({}); } }, [key]);
    const set = (change: string, v: 'yes' | 'no') => {
        const next = { ...all };
        if (next[change] === v) delete next[change]; else next[change] = v;
        setAll(next);
        localStorage.setItem(key, JSON.stringify(next));
    };
    return [all, set];
}

// A claim the owner marked "Take it out" is kept beside the yes and no answers, under its own key.
const claimKey = (claim: string) => `claim:${claim}`;
// "It's true" saves the claim as an answered question, so later runs count it as a fact. `truth` is capped at 300, a question at 400.
const claimQuestion = (claim: string) => `Is this true? ${claim}`;

// What the rewrite of one piece is told about the owner's decisions. Claims don't say which piece they are in, so both pieces get them.
export const decidedNote = (changes: Change[], d: Decisions, piece: Change['piece'], claims: string[] = []) => {
    const pick = (v: 'yes' | 'no') => changes.filter((c) => c.piece === piece && d[c.change] === v).map((c) => `- ${c.change}`);
    const yes = pick('yes'), no = pick('no'), out = claims.filter((c) => d[claimKey(c)] === 'no').map((c) => `- ${c}`);
    return [
        yes.length ? `The owner said yes to these suggested changes. Make them:\n${yes.join('\n')}` : '',
        no.length ? `The owner said no to these suggested changes. Don't make them, even though a reviewer suggested them:\n${no.join('\n')}` : '',
        out.length ? `The owner wants these claims taken out, wherever this piece makes them:\n${out.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
};

const PIECE_LABEL: Record<Change['piece'], string> = { resume: 'Resume', 'cover-letter': 'Cover letter' };

// Yes or no on suggested changes, one row each.
function ChangeRows({ changes, decisions, decide }: { changes: Change[]; decisions: Decisions; decide: (change: string, v: 'yes' | 'no') => void }) {
    return changes.map((c) => (
        <div key={`${c.piece}:${c.change}`} className="kit-ask" role="group" aria-label={c.change}>
            <div>
                <p className={`small ${c.blocker ? 'kit-must' : 'muted'}`}>{c.blocker ? `Must fix, ${PIECE_LABEL[c.piece].toLowerCase()}` : PIECE_LABEL[c.piece]}</p>
                <p>{c.change}</p>
            </div>
            <div className="row">
                {(['yes', 'no'] as const).map((v) => (
                    <button key={v} type="button" className="chip" aria-pressed={decisions[c.change] === v} onClick={() => decide(c.change, v)}>{v === 'yes' ? 'Yes' : 'No'}</button>
                ))}
            </div>
        </div>
    ));
}

// A claim the reviewers couldn't find in the master resume. True saves it as a fact; Take it out goes in the rewrite's note.
function ClaimRow({ claim, kitName, fact, out, decide }: { claim: string; kitName: string; fact?: SupplementEntry; out: boolean; decide: (change: string, v: 'yes' | 'no') => void }) {
    const act = useAct();
    // Once it is on its way into the master it can only be changed on the Master page.
    const settled = !!fact && fact.status !== 'open';
    const dropFact = async () => !fact || act({ type: 'dismissSupplement', id: fact.id }, 'No longer saved as true.');
    return (
        <div className="kit-ask" role="group" aria-label={claim}>
            <div><p className="small kit-must">Not in your master resume</p><p>{claim}</p></div>
            <div className="row">
                <ActionButton className="chip" aria-pressed={!!fact} disabled={settled} title="Saves it as a fact you supplied. Later runs count it as true." action={async () => {
                    if (fact) return dropFact();
                    const ok = await act({ type: 'addSupplement', text: 'Yes, it is true.', question: claimQuestion(claim), kit: kitName }, 'Saved as true.');
                    if (ok && out) decide(claimKey(claim), 'no');
                }}>It’s true</ActionButton>
                <ActionButton className="chip" aria-pressed={out} disabled={settled} title="Your next rewrite takes it out." action={async () => { if (await dropFact()) decide(claimKey(claim), 'no'); }}>Take it out</ActionButton>
            </div>
        </div>
    );
}

const NAME_RE = /^[a-z0-9-]+$/;
const companyOf = (companies: Company[], meta: Meta) => (meta.company ? findCompany(companies, meta.company) as Company | undefined : undefined);
// The application for a kit's job: same posting id, else same role title.
const appliedFor = (companies: Company[], meta: Meta) => companyOf(companies, meta)
    ?.applications?.find((x) => (meta.postingId ? x.postingId === meta.postingId : false) || x.role.toLowerCase() === meta.role?.toLowerCase());
// Not pursuing: the company is ruled out, or the kit's job was skipped. Undo is saving the job again.
const notPursuing = (companies: Company[], meta: Meta) => companyOf(companies, meta)?.stance === 'Ruled out'
    || (Boolean(meta.postingId) && companyOf(companies, meta)?.jobs?.[meta.postingId!]?.state === 'skipped');
const who = (m?: string) => (m === 'codex' ? 'Codex' : 'Claude');

// Reloads the page's data when the runs it cares about end, even while other runs keep going.
const KIT_RUN = /^(kit|review|revise|piece) /;
function useKitStatus(load: () => void, matches: (title: string) => boolean) {
    const toast = useToast();
    const client = useQueryClient();
    const count = useActiveRuns().filter((r) => matches(r.title ?? '')).length;
    const was = useRef(0);
    const reload = useRef(load);
    reload.current = load;
    useEffect(() => {
        if (was.current && !count) { toast('Finished. Refreshing.'); reload.current(); }
        was.current = count;
    }, [count, toast]);
    // Ask for a fresh status look once GitHub has had time to list the new run.
    return { started: () => setTimeout(() => client.invalidateQueries({ queryKey: ['status'] }), 4000) };
}

// "Starting…" until GitHub lists the run, then the run's own working line.
function PendingStatus({ kit }: { kit: Pending }) {
    const labels = useWorking(kit.company, kit.role);
    return labels.length ? <Working company={kit.company} role={kit.role} /> : <span className="meta">Starting…</span>;
}

type Listed = { name: string; meta: Meta; updatedAt: string };
const SORTS = [['created', 'Created'], ['updated', 'Updated']] as const; // same order as the date cells
const dateOf = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—');

export function KitsPage() {
    const [kits, setKits] = useState<Listed[] | null>(null);
    const [failed, setFailed] = useState('');
    const load = useCallback(async () => {
        // A failed listing keeps what's shown; with nothing shown yet, the page says why (AppBar says when it'll be back).
        try {
            const rows = await getApi<KitRow[]>('/api/kits');
            setKits(rows.map(({ key, updatedAt, ...meta }) => ({ name: key, meta, updatedAt: updatedAt ?? '' })));
            setFailed('');
        } catch (e) { setFailed((e as Error).message); }
    }, []);
    useEffect(() => { load(); }, [load]);
    const { started } = useKitStatus(load, (t) => KIT_RUN.test(t));
    const [params, setParams] = useSearchParams();
    const [formOpen, setFormOpen] = useState(false);
    const sort = params.get('sort') === 'created' ? 'created' : 'updated';
    const setSort = (to: string) => setParams((p) => { if (to === 'updated') p.delete('sort'); else p.set('sort', to); return p; }, { replace: true });
    // Kits started from this page show at once; each goes when its folder turns up in the list.
    const [pending, setPending] = useState<Pending[]>([]);
    const same = (a: Pending, m: Meta) => a.company.toLowerCase() === m.company?.toLowerCase() && a.role.toLowerCase() === m.role?.toLowerCase();
    const waiting = pending.filter((p) => !kits?.some((k) => same(p, k.meta)));
    const companies = useCompanies().data ?? [];
    const co = (m: Meta) => companies.find((c) => c.name.toLowerCase() === m.company?.toLowerCase());
    // ISO strings sort as text; a kit with no date goes last.
    const key = (k: Listed) => (sort === 'created' ? k.meta.startedAt : k.updatedAt) ?? '';
    const [showDropped, setShowDropped] = useState(false);
    const dropped = (kits ?? []).filter((k) => notPursuing(companies, k.meta)).length;
    const shown = [...(kits ?? [])].filter((k) => showDropped || !notPursuing(companies, k.meta)).sort((a, b) => key(b).localeCompare(key(a)));
    const head = (id: string, label: string) => (
        <th scope="col" aria-sort={sort === id ? 'descending' : undefined}>
            <button type="button" className="th-sort" onClick={() => setSort(id)}>{label}{sort === id ? ' ↓' : ''}</button>
        </th>
    );
    return (
        <main className="page">
            <header className="top">
                <h1>Application kits</h1>
                <Button className="primary" onClick={() => setFormOpen(true)}>New kit</Button>
            </header>
            {!kits ? <p className="sub">{failed ? `Couldn't load the kits. ${failed}` : 'Loading…'}</p>
                : kits.length || waiting.length
                    ? (
                        <div className="table-box">
                            <table className="list cards">
                                <thead><tr><th scope="col">Kit</th><th scope="col">Status</th>{SORTS.map(([id, label]) => head(id, label))}</tr></thead>
                                <tbody>
                                    {waiting.map((p, i) => (
                                        <tr key={`pending-${i}`}>
                                            <td className="job-cell"><strong>{p.role}</strong><div className="co muted">{p.company}</div></td>
                                            <td className="small"><PendingStatus kit={p} /></td>
                                            <td className="small muted">—</td><td className="small muted">—</td>
                                        </tr>
                                    ))}
                                    {shown.map((k) => (
                                        <LinkRow key={k.name} to={`/kits/${k.name}`}>
                                            <td className="job-cell">
                                                <Link to={`/kits/${k.name}`}><strong>{k.meta.role || 'Open kit'}</strong></Link> {k.meta.postingId && <Link className="posting" to={`/jobs/${k.meta.postingId}`}>Job</Link>} <PostingLink url={k.meta.url} />
                                                <div className="co muted">{co(k.meta) ? <CompanyLink company={co(k.meta)!} /> : (k.meta.company ?? k.name)}</div>
                                            </td>
                                            <td className="small">
                                                {appliedFor(companies, k.meta) ? <span className="tag applied">Applied</span> : notPursuing(companies, k.meta) ? <span className="tag">Not pursuing</span> : <span className="meta">Not applied</span>}
                                                {k.meta.company && <Working company={k.meta.company} role={k.meta.role} />}
                                            </td>
                                            <td className="small nowrap muted">{dateOf(k.meta.startedAt)}</td>
                                            <td className="small nowrap muted">{dateOf(k.updatedAt)}</td>
                                        </LinkRow>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )
                    : <p className="empty">No kits yet. Start one with New kit or from a job.</p>}
            {dropped > 0 && <Button className="link link-action" onClick={() => setShowDropped((x) => !x)}>{showDropped ? 'Hide' : 'Show'} {dropped} not pursuing</Button>}
            <NewKitPopup open={formOpen} onOpenChange={setFormOpen} onStarted={(kit) => { setPending((x) => [kit, ...x]); started(); }} />
        </main>
    );
}

// Questions the reviewers want answered. An answer becomes a fact every later kit, review and revision may use.
// Questions from before kinds existed: one that opens like "Did you…" and offers no alternatives reads as yes-no. Other… still opens the text box.
const YES_NO = /^(did|do|does|have|has|had|are|is|was|were|can|could|would|will)\b(?!.*\bor\b)/i;
const kindOf = (q: Question) => q.kind ?? (YES_NO.test(q.question) ? 'yes-no' : undefined);
const HINT: Record<string, string> = { short: 'A sentence or two', example: 'One short example: what you did, where, the result' };
type Asked = { question: string; why: string; kind?: string; options?: string[]; followUps?: Record<string, string> };
// The resume's and the letter's notes can ask the same thing: show it once.
const openQuestions = (questions: Question[], facts: SupplementEntry[], kitName: string) => [...new Map(questions.map((q): Asked => readQuestion({ ...q, kind: kindOf(q) })).map((q) => [q.question, q])).values()]
    .filter((q) => !facts.some((f) => f.kit === kitName && f.question === q.question));

// One question: its answer buttons, then a text box for Other…, a follow-up, or a question with no buttons.
function QuestionRow({ q, kitName }: { q: Asked; kitName: string }) {
    const act = useAct();
    const [chosen, setChosen] = useState<string[]>([]);
    const [other, setOther] = useState(false);
    const [text, setText] = useState('');
    const several = q.kind === 'pick-several';
    const opts = q.kind === 'yes-no' ? ['Yes', 'No'] : several ? [...q.options!, NONE] : q.kind === 'pick' ? q.options! : [];
    const followUp = [...new Set(chosen.map((o) => q.followUps?.[o]).filter(Boolean))].join(' ');
    const box = !opts.length || other || !!followUp;
    const typed = box ? text.trim() : '';
    // The follow-up goes in the saved answer: later runs see only the first question and this text.
    const answer = [chosen.join(', '), typed && (followUp ? `${followUp} ${typed}` : typed)].filter(Boolean).join('. ');
    const save = (a: string) => act({ type: 'addSupplement', text: a, question: q.question, kit: kitName }, 'Saved. Your next review or revision will use it.');
    const choose = (o: string) => {
        if (!several) { setOther(false); setChosen(chosen.includes(o) ? [] : [o]); return; }
        if (o === NONE) setOther(false);
        setChosen(chosen.includes(o) ? chosen.filter((c) => c !== o) : o === NONE ? [o] : [...chosen.filter((c) => c !== NONE), o]);
    };
    const skip = <ActionButton title="Hides this question. Later reviews won't ask it again." action={() => act({ type: 'addSupplement', text: 'Skipped.', question: q.question, kit: kitName, skip: true }, 'Skipped.')}>Skip</ActionButton>;
    const saveRow = box || several;
    return (
        <div className="stack">
            <p className="prose"><b>{q.question}</b></p>
            {q.why && <p className="meta">{q.why}</p>}
            {opts.length > 0 && (
                <div className="row" role="group" aria-label={`Answers to: ${q.question}`}>
                    {several && <span className="meta">Pick all that apply</span>}
                    {opts.map((o) => several || q.followUps?.[o]
                        ? <button key={o} type="button" className="chip" aria-pressed={chosen.includes(o)} onClick={() => choose(o)}>{o}</button>
                        : <ActionButton key={o} className="chip" title="Saves this as your answer." action={() => save(o)}>{o}</ActionButton>)}
                    <button type="button" className="chip" aria-pressed={other} onClick={() => { setOther(!other); setChosen(several ? chosen.filter((c) => c !== NONE) : []); }}>Other…</button>
                    {!saveRow && skip}
                </div>
            )}
            {saveRow && (
                <div className="stack">
                    {followUp && <p className="prose">{followUp}</p>}
                    {box && <textarea rows={2} aria-label={`Your answer to: ${followUp || q.question}`} placeholder={followUp ? 'Optional' : HINT[q.kind ?? '']} value={text} onChange={(e) => setText(e.target.value)}
                        // Ctrl/⌘-Enter presses this question's Save answer (a no-op while it is disabled or busy).
                        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.row button')?.click(); } }} />}
                    <div className="row">
                        <ActionButton disabled={!answer} title="Saved as a fact you supplied. You can merge it into your master resume from the Master page." action={() => save(answer)}>Save answer</ActionButton>
                        {skip}
                    </div>
                </div>
            )}
        </div>
    );
}

type KitData = { meta: Meta; kit: KitResult; files: { name: string; at: string }[]; savedAt: Record<string, string>; notes: { piece: string; text: string; questions: Question[] }[] };

// The writer's notes: the HTML comments at the top of a draft. The .docx leaves them out.
export const topNotes = (md: string): string => {
    const out: string[] = [];
    let rest = md;
    for (let m = /^\s*<!--([\s\S]*?)-->/.exec(rest); m; m = /^\s*<!--([\s\S]*?)-->/.exec(rest)) {
        out.push(m[1].trim().replace(/^Notes:\s*/i, ''));
        rest = rest.slice(m[0].length);
    }
    return out.filter(Boolean).join('\n');
};
// A `Question:` line in the notes goes to the questions card, where it can be answered.
// `Question (pick: A / B / C): … [A: second question]` gives it a kind and follow-ups (prompts/question-formats.md).
const QUESTION_LINE = /^\s*(?:-\s*)?`?Question(?: for you)?(?:\s*\(\s*([\w-]+)\s*:?\s*([^)]*)\))?:`?\s*/i;
const FOLLOW_UP = /\s*\[([^:\]]+):\s*([^\]]+)\]\s*$/;
const noteQuestion = (line: string): Question => {
    const m = QUESTION_LINE.exec(line)!;
    let question = line.slice(m[0].length).trim();
    const followUps: Record<string, string> = {};
    for (let f = FOLLOW_UP.exec(question); f; f = FOLLOW_UP.exec(question)) {
        followUps[f[1].trim()] = f[2].trim();
        question = question.slice(0, f.index);
    }
    // Spaced slashes split first, so an option can be CI/CD.
    return { question, followUps, ...(m[1] && { kind: m[1].toLowerCase() }), ...(m[2] && { options: m[2].split(/\s\/\s/.test(m[2]) ? /\s+\/\s+/ : '/') }) };
};
export const splitNotes = (text: string) => {
    const lines = text.split('\n');
    return {
        text: lines.filter((l) => !QUESTION_LINE.test(l)).join('\n').trim(),
        questions: lines.filter((l) => QUESTION_LINE.test(l)).map(noteQuestion).filter((q) => q.question),
    };
};
const newestOf = (names: string[], piece: string) => Math.max(0, ...names.map((f) => Number(new RegExp(`^${piece}-(\\d+)\\.md$`).exec(f)?.[1] ?? 0)));

const PIECE_NAMES: [string, string][] = [['draft', 'Resume'], ['cover-letter', 'Cover letter'], ['answers', 'Form answers']];
const stamp = (at: string) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// Each saved version and each review, newest first.
function KitLog({ files, reviews }: { files: { name: string; at: string }[]; reviews: { model: string; at: string }[] }) {
    const versions = PIECE_NAMES.flatMap(([base, label]) => files.flatMap(({ name: f, at }) => {
        const n = Number(new RegExp(`^${base}-(\\d+)\\.md$`).exec(f)?.[1] ?? 0);
        return n ? [{ file: f, at, n, text: n === 1 ? `${label}, first draft` : `${label} rewritten, version ${n}` }] : [];
    }));
    if (!versions.length && !reviews.length) return null;
    const rows = [
        ...versions.map((v) => ({ key: v.file, at: v.at, text: v.text })),
        ...reviews.map((r, i) => ({ key: `review-${i}`, at: r.at, text: `Feedback from ${who(r.model)}` })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    return (
        <Fold className="kit-log" title={`Activity (${rows.length})`}>
            <ul>{rows.map((r) => <li key={r.key}><span className="meta">{r.at ? stamp(r.at) : ''}</span> {r.text}</li>)}</ul>
        </Fold>
    );
}

// One step of the checklist: its number (a check once done), heading and content.
function Step({ n, title, done, now, aside, children }: { n: number; title: string; done: boolean; now: boolean; aside?: ReactNode; children: ReactNode }) {
    return (
        <li className="kit-step" aria-current={now ? 'step' : undefined}>
            <span className={`kit-step-n${done ? ' done' : ''}`} aria-hidden="true">
                {done ? <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 7.5l3 3 6-7" /></svg> : n}
            </span>
            <section className="kit-step-body" aria-label={title}>
                <div className="kit-step-head"><h2>{title}</h2>{aside && <span className="small muted">{aside}</span>}</div>
                {children}
            </section>
        </li>
    );
}

// Phones pin the current step above the bottom bar; wide screens show every step's button already.
const PHONE = '(max-width: 600px)';
const usePhone = () => useSyncExternalStore(
    (changed) => { const m = window.matchMedia?.(PHONE); m?.addEventListener?.('change', changed); return () => m?.removeEventListener?.('change', changed); },
    () => Boolean(window.matchMedia?.(PHONE).matches),
);

export function KitPage() {
    const { name = '' } = useParams();
    const [data, setData] = useState<KitData | null>(null);
    const [failed, setFailed] = useState('');
    const load = useCallback(async () => {
        // Without the kit there's nothing to show: keep what's shown, or say why.
        let got: { kit: Meta & { state?: KitResult }; files: { name: string; at: string }[] };
        try { got = await getApi(`/api/kit?key=${encodeURIComponent(name)}`); } catch (e) { setFailed(notFound(e) ? 'No such kit.' : `Couldn't load this kit. ${(e as Error).message}`); return; }
        setFailed('');
        const { state, ...meta } = got.kit;
        const names = got.files.map((f) => f.name);
        // When each piece's newest version was saved.
        const savedAt = Object.fromEntries(['draft', 'cover-letter', 'answers'].map((base) => {
            const k = newestOf(names, base);
            return [base, got.files.find((f) => f.name === `${base}-${k}.md`)?.at ?? ''];
        }));
        const notes = await Promise.all([['Resume', 'draft'], ['Cover letter', 'cover-letter']].map(async ([piece, base]) => {
            const k = newestOf(names, base);
            return { piece, ...splitNotes(k ? topNotes(await apiText(kitFileUrl(name, `${base}-${k}.md`)).catch(() => '')) : '') };
        }));
        setData({ meta, kit: state ?? {}, files: got.files, savedAt, notes });
    }, [name]);
    useEffect(() => { if (NAME_RE.test(name)) load(); }, [name, load]);
    const { started } = useKitStatus(load, (t) => {
        const d = describeRun(t);
        return !!d && KIT_RUN.test(t) && d.company.toLowerCase() === (data?.meta.company ?? '').toLowerCase() && (!d.role || d.role.toLowerCase() === (data?.meta.role ?? '').toLowerCase());
    });
    const act = useAct();
    const lastReview = (data?.kit.reviews ?? []).reduce((m, r) => (r.at > m ? r.at : m), '');
    const [decisions, decide] = useDecisions(`kit-changes:${name}:${lastReview}`);
    useEffect(() => { document.title = data?.meta.company ? `${data.meta.company}, ${data.meta.role ?? 'kit'} · Kit · Job search` : 'Kit · Job search'; }, [data?.meta.company, data?.meta.role]);
    const companies = useCompanies().data ?? [];
    const company = companyOf(companies, data?.meta ?? {});
    const applied = data && appliedFor(companies, data.meta);
    const dropped = data && notPursuing(companies, data.meta);
    // The job this kit is for, and its write-up's overview (the job page's "About the job").
    const posting = usePostings().data?.find((p) => p.id === data?.meta.postingId);
    const { lead } = useWriteUp(posting);
    const { data: facts = [] } = useSupplement();
    const running = useWorking(data?.meta.company ?? '', data?.meta.role).some((l) => /kit|resume|cover letter|form answers/i.test(l));
    const phone = usePhone();

    if (!NAME_RE.test(name)) return <main className="page"><Link to="/kits">Back to kits</Link><p className="empty">No such kit.</p></main>;
    if (!data) return <main className="page"><Link to="/kits">Back to kits</Link><p className="sub">{failed || 'Loading…'}</p></main>;
    const { meta, kit, files, savedAt, notes } = data;
    const saved = (base: string) => (savedAt[base] ? `, saved ${whenText(new Date(savedAt[base]))}` : '');
    const names = files.map((x) => x.name);
    const has = (f: string) => names.includes(f);
    const latestNo = (piece: string) => newestOf(names, piece);
    const draftNo = latestNo('draft');
    const letterNo = latestNo('cover-letter');
    const answersNo = latestNo('answers');
    const ctx: Ctx | null = meta.company && meta.role ? { company: meta.company, role: meta.role, url: meta.url, postingId: meta.postingId, applied: Boolean(applied), ...(applied && applied.outcome !== 'applied' && { closedApplication: applied.id }) } : null;
    const preview = (file: string, label: string) => has(file) && <a className="btn" href={`#/kits/${name}/preview/${file}`} target="_blank" rel="noreferrer">{label}</a>;
    // The file is stored as resume.docx; the saved copy is named for the job, so it is ready to upload.
    const jobName = [meta.company, meta.role].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    const savedAs = (file: string) => (jobName ? (file === 'resume.docx' ? `${jobName}.docx` : file === 'cover-letter.docx' ? `${jobName} - Cover letter.docx` : file) : file);
    const download = (file: string, label: string) => has(file) && <a className="btn" href={kitFileUrl(name, file)} download={savedAs(file)}>{label}</a>;


    // Rewritten since its last review: what that review asked for has been dealt with. A kit's own critique has no
    // review time, so there the note a rewrite leaves (kit-note.js) says it.
    const rewritten = (piece: Change['piece']) => (lastReview
        ? Date.parse(savedAt[piece === 'resume' ? 'draft' : 'cover-letter']) > Date.parse(lastReview)
        : Boolean(kit.ownerNotes?.some((n) => n.piece === piece)));
    const changes = (kit.changes ?? []).filter((c) => !rewritten(c.piece));
    const must = changes.filter((c) => c.blocker);
    const optional = changes.filter((c) => !c.blocker);
    // A claim doesn't say which piece it is in, so it stays until both have been rewritten.
    const claims = rewritten('resume') && (!letterNo || rewritten('cover-letter')) ? [] : [...new Set(kit.truth ?? [])];
    const factFor = (claim: string) => facts.find((f) => f.kit === name && f.question === claimQuestion(claim) && f.status !== 'dismissed');
    const isOut = (claim: string) => decisions[claimKey(claim)] === 'no';
    const questions = openQuestions([...(kit.questions ?? []), ...notes.flatMap((x) => x.questions.map((q) => ({ ...q, why: `The writer asked, for the ${x.piece.toLowerCase()}.` })))], facts, name);
    const left = must.filter((c) => !decisions[c.change]).length + claims.filter((c) => !factFor(c) && !isOut(c)).length + questions.length;
    // Decided, but not in the files yet: a yes, a claim to take out, or an answer saved after the newest piece.
    const newest = Math.max(...[savedAt.draft, savedAt['cover-letter']].map((t) => Date.parse(t) || 0));
    const unused = changes.some((c) => decisions[c.change] === 'yes') || claims.some((c) => isOut(c) && !factFor(c))
        || facts.some((f) => f.kit === name && (f.status === 'open' || f.status === 'merging') && Date.parse(f.at) > newest);
    const stage = applied ? 'done' : !draftNo ? 'none' : left ? 'decide' : unused ? 'rewrite' : 'send';
    const ready = !!kit.readyAt && Object.values(savedAt).every((t) => !t || Date.parse(t) <= Date.parse(kit.readyAt!));
    const stageText = { done: '', none: '', decide: `${left} to decide`, rewrite: 'Ready to rewrite', send: ready ? 'Ready to send' : 'Nothing left to decide' }[stage];
    const noteFor = (piece: Change['piece']) => decidedNote(changes, decisions, piece, claims.filter((c) => !factFor(c)));
    const bothDef = kitReviseAll({ resume: noteFor('resume'), 'cover-letter': noteFor('cover-letter') });
    const rewriteButton = ctx && draftNo > 0 && (
        <OpenAction def={letterNo ? bothDef : kitRevise('resume', noteFor('resume'))} ctx={ctx} onDone={started} className={stage === 'rewrite' ? 'primary' : undefined}>{letterNo ? 'Rewrite both…' : 'Rewrite resume…'}</OpenAction>
    );
    const appliedButton = ctx && !applied && <OpenAction def={MARK_APPLIED} ctx={ctx} className={stage === 'send' ? 'primary' : undefined}>Mark applied</OpenAction>;
    // Skip job, or Pursue again once skipped. A ruled-out company's kit comes back only when the company does.
    const pursue = !applied && company?.stance !== 'Ruled out' && meta.company && meta.role && meta.postingId && (() => {
        const body = { company: meta.company, postingId: meta.postingId, leadKey: posting?.leadKey ?? company?.jobs?.[meta.postingId]?.leadKey, role: meta.role, url: meta.url };
        return dropped
            ? <Decide kind="save" body={body} done={`Back on: ${meta.role}.`} title="Pursue this job again. It moves back to Saved.">Pursue again</Decide>
            : <Decide kind="skip" body={body} done={`Not pursuing ${meta.role}.`} title="Skip this kit's job. The kit stays, hidden on Kits behind a toggle.">Skip job</Decide>;
    })();
    const file = (label: string, state: string, buttons: ReactNode) => (
        <div className="kit-piece" role="group" aria-label={label}>
            <div><h3>{label}</h3><span className="meta">{state}</span></div>
            <div className="row">{buttons}</div>
        </div>
    );

    return (
        <main className="page kit-page">
            <Link to="/kits">Back to kits</Link>
            <header className="top">
                <div>
                    <div className="title-row">
                        <h1>{meta.company ?? name}, {meta.role ?? ''}</h1>
                        {meta.company && <Working company={meta.company} role={meta.role} />}
                        {stageText && !running && !dropped && !phone && <b className={`kit-stage${stage === 'send' ? ' ok' : ''}`}>{stageText}</b>}
                    </div>
                    {!applied && dropped && <p className="tag">Not pursuing</p>}
                    {applied && <p className={`tag${applied.outcome === 'applied' ? ' applied' : ''}`}>{applied.outcome === 'applied' ? 'Applied' : `Applied, ${applied.outcome}`} <span>{applied.approx ? 'about ' : ''}{applied.appliedOn}</span></p>}
                    {applied?.outcome === 'applied' && <p className="small"><NextStep app={applied} /></p>}
                    <p className="row kit-links">
                        {meta.postingId && <Link to={`/jobs/${meta.postingId}`}>Open job</Link>}
                        <PostingLink url={meta.url} text="Open posting" />
                        {company && <CompanyLink company={company}>Open company</CompanyLink>}
                    </p>
                </div>
                <div className="row">
                    {dropped && pursue}
                    {applied && company && <FollowedUpButton company={company} app={applied} />}
                    {ctx?.closedApplication && <OpenAction def={REOPEN_APPLICATION} ctx={ctx}>Reopen application</OpenAction>}
                </div>
            </header>
            <div className="kit-cols">
                <ol className="kit-steps">
                    <Step n={1} title="Decide" done={draftNo > 0 && !left} now={stage === 'decide'} aside={left ? `${left} left` : ''}>
                        <p className="muted">{left || changes.length || claims.length ? 'Nothing changes in the files until you rewrite.' : 'Nothing to decide. Ask for feedback to get suggestions and questions.'}</p>
                        <ChangeRows changes={must} decisions={decisions} decide={decide} />
                        {claims.map((c) => <ClaimRow key={c} claim={c} kitName={name} fact={factFor(c)} out={isOut(c) && !factFor(c)} decide={decide} />)}
                        {questions.length > 0 && (
                            <section className="kit-questions" aria-label="Questions for you">
                                {questions.map((q) => <QuestionRow key={q.question} q={q} kitName={name} />)}
                            </section>
                        )}
                        {optional.length > 0 && (
                            <Fold className="fold-box" label="Optional suggestions" title={`${optional.length} optional suggestion${optional.length === 1 ? '' : 's'}`}>
                                <ChangeRows changes={optional} decisions={decisions} decide={decide} />
                            </Fold>
                        )}
                        <div className="row">{ctx && <OpenAction def={KIT_REVIEW} ctx={ctx} onDone={started}>Get feedback + questions…</OpenAction>}</div>
                    </Step>
                    {draftNo > 0 && (
                        <Step n={2} title="Rewrite" done={!left && !unused} now={stage === 'rewrite'}>
                            <p className="muted">{left ? 'Best after you decide. You can rewrite now with what you have answered.' : unused ? 'Puts your answers into the files.' : 'Nothing waiting to go in. You can still rewrite with a note.'}</p>
                            <div className="row">
                                {!(phone && stage === 'rewrite') && rewriteButton}
                                {ctx && letterNo > 0 && <OpenAction def={kitRevise('resume', noteFor('resume'))} ctx={ctx} onDone={started}>Resume only…</OpenAction>}
                                {ctx && letterNo > 0 && <OpenAction def={kitRevise('cover-letter', noteFor('cover-letter'))} ctx={ctx} onDone={started}>Cover letter only…</OpenAction>}
                            </div>
                        </Step>
                    )}
                    <Step n={draftNo ? 3 : 2} title="Send" done={Boolean(applied)} now={stage === 'send'}>
                        <div>
                            {file('Resume', draftNo ? `Draft ${draftNo}${saved('draft')}` : 'None yet', <>{preview('resume.docx', 'Preview')}{download('resume.docx', 'Download')}</>)}
                            {file('Cover letter', letterNo ? `Version ${letterNo}${saved('cover-letter')}` : 'None yet', letterNo
                                ? <>{preview('cover-letter.docx', 'Preview')}{download('cover-letter.docx', 'Download')}</>
                                : ctx && <OpenAction def={kitAdd('cover-letter', false)} ctx={ctx} onDone={started}>Write…</OpenAction>)}
                            {file('Form answers', answersNo ? `Version ${answersNo}${saved('answers')}` : 'None yet', <>
                                {ctx && <OpenAction def={kitAdd('answers', answersNo > 0)} ctx={ctx} onDone={started}>{answersNo ? 'Rewrite…' : 'Write…'}</OpenAction>}
                                {answersNo > 0 && download('answers.md', 'Download')}
                            </>)}
                        </div>
                        {!applied && <p className="muted">{unused ? 'You can send these files any time. They don’t have all your answers yet.' : 'Apply on the company’s site, then mark it here.'}</p>}
                        {!applied && !(phone && stage === 'send') && <div className="row">{appliedButton}</div>}
                    </Step>
                </ol>
                <aside className="kit-side" aria-label="More about this kit">
                    {!!kit.keywords?.length && (
                        <section aria-label="Keyword filters">
                            <h3>Keyword filters</h3>
                            <p className="meta">Must-have terms from the posting, and whether the resume uses them.</p>
                            {kit.keywords.map((k) => (
                                <div key={k.term} className="kw">
                                    <span>{k.term}</span>
                                    <span className={k.state === 'used' ? 'kw-used' : 'kw-gap'}>{k.state === 'used' ? 'Used' : k.state === 'missing' ? 'Missing' : 'Not in master file'}</span>
                                </div>
                            ))}
                        </section>
                    )}
                    {lead?.overview && <section><Fold title="About the job"><p className="prose"><RichText text={lead.overview} /></p></Fold></section>}
                    {notes.some((x) => x.text) && (
                        <section aria-label="Notes from the writer">
                            <Fold title="Notes from the writer">
                                {notes.filter((x) => x.text).map((x) => <div key={x.piece}><h5>{x.piece}</h5><p className="prose kit-notes">{x.text}</p></div>)}
                            </Fold>
                        </section>
                    )}
                    {(files.length > 0 || !!kit.reviews?.length) && <section><KitLog files={files} reviews={kit.reviews ?? []} /></section>}
                    {meta.company && (
                        <section aria-label="Ask about this job">
                            <AskPanel company={meta.company} postingId={meta.postingId} role={meta.role} kit={name} open folded />
                        </section>
                    )}
                    {!dropped && pursue && <section><div className="row">{pursue}</div></section>}
                </aside>
            </div>
            {phone && stageText && !running && !dropped && (
                <div className="kit-next"><b className={`kit-stage${stage === 'send' ? ' ok' : ''}`}>{stageText}</b>{stage === 'rewrite' ? rewriteButton : stage === 'send' && appliedButton}</div>
            )}
        </main>
    );
}

// Opens in its own window: the real .docx drawn the way Word would, so what you see is what you download.
export function DocPreview() {
    const { name = '', file = '' } = useParams();
    const box = useRef<HTMLDivElement>(null);
    const [error, setError] = useState('');
    const [fitZoom, setFitZoom] = useState(1);
    const [picked, setZoom] = useState<number | null>(null); // null: fit the window
    const zoom = picked ?? fitZoom;
    const step = (d: number) => setZoom(Math.min(3, Math.max(0.3, Math.round((zoom + d) * 10) / 10)));
    useEffect(() => {
        if (!NAME_RE.test(name) || !/^(resume|cover-letter)\.docx$/.test(file)) { setError('No such file.'); return; }
        document.title = `${file.replace('.docx', '')} preview · Job search`;
        // Pages are a fixed 8.5in wide: on a phone, shrink them to the screen instead of cutting off the left edge.
        const fit = () => {
            const b = box.current;
            const page = b?.querySelector<HTMLElement>('section.docx');
            if (!b?.parentElement || !page) return;
            setFitZoom(Math.min(1, (b.parentElement.clientWidth - 16) / page.offsetWidth));
        };
        let alive = true;
        (async () => {
            const [{ renderAsync }, blob] = await Promise.all([import('docx-preview'), apiBlob(kitFileUrl(name, file))]);
            if (alive && box.current) await renderAsync(blob, box.current, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: false });
            fit();
        })().catch((e) => alive && setError(e.message));
        addEventListener('resize', fit);
        return () => { alive = false; removeEventListener('resize', fit); };
    }, [name, file]);
    return (
        <div className="docx-host">
            {error ? <p className="empty">{error}</p> : <>
                <div className="docx-zoom" role="toolbar" aria-label="Zoom">
                    <button type="button" aria-label="Zoom out" onClick={() => step(-0.1)}>−</button>
                    <span aria-live="polite">{Math.round(zoom * 100)}%</span>
                    <button type="button" aria-label="Zoom in" onClick={() => step(0.1)}>+</button>
                    <button type="button" onClick={() => setZoom(null)} disabled={picked === null}>Fit</button>
                </div>
                <div ref={box} style={{ zoom }} />
            </>}
        </div>
    );
}
