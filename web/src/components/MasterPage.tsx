import { useState } from 'react';
import Markdown from 'react-markdown';
import { getJson, getText } from '../api';
import { useQuery } from '@tanstack/react-query';
import { useAct, useSupplement, useTidying } from '../data';
import type { SupplementEntry } from '../model';
import { ActionButton, useConfirm } from '../toast';
import { Choice, Fold, Loading } from './ui';
import { waiting } from '../../../lib/supplement.js';

// The owner lists the headings code may add to. A missing file just means none: nothing can be merged.
const useSections = () => useQuery({ queryKey: ['master-sections'], queryFn: () => getJson<string[]>('data/master-sections.json').catch(() => [] as string[]) });

// master-resume.md as plain text, loaded only when the owner opens it.
function MasterPreview() {
    const [open, setOpen] = useState(false);
    const { data, isLoadingError: isError } = useQuery({ queryKey: ['master-md'], queryFn: () => getText('master-resume.md'), enabled: open });
    return (
        <Fold className="group" heading="h2" title="master-resume.md" onOpenChange={setOpen}>
            {isError ? <p className="meta" role="alert">Couldn't load master-resume.md.</p>
                : data === undefined ? <p className="muted small">Loading…</p>
                : <div className="md"><Markdown>{data}</Markdown></div>}
        </Fold>
    );
}

function Fact({ entry, sections }: { entry: SupplementEntry; sections: string[] }) {
    const act = useAct();
    const ask = useConfirm();
    const [text, setText] = useState(entry.text);
    const [picked, setSection] = useState('');
    // The headings can load after the card: default at render, not in useState.
    const section = picked || entry.section || sections[0] || '';
    const merging = entry.status === 'merging';
    return (
        <li className="card stack">
            {entry.question && <p className="meta">Asked: {entry.question}</p>}
            <textarea rows={3} aria-label="The fact, as it will read in your master resume" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="row">
                <span className="row">Add under <Choice label="Heading to add under" value={section} onChange={setSection} options={sections.map((s) => ({ value: s, label: s }))} /></span>
                <ActionButton
                    className="primary"
                    disabled={!section || !text.trim()}
                    title="A short job adds this line to master-resume.md under that heading, commits it, and marks the fact merged. Script, no model."
                    action={async () => { if (await ask(`Add this line to master-resume.md under "${section}"?`)) await act({ type: 'mergeSupplement', id: entry.id, section, text: text.trim() }, 'Merging. The line lands in master-resume.md in a minute.'); }}
                >{merging ? 'Try the merge again' : 'Add to master'}</ActionButton>
                {!merging && text.trim() !== entry.text && <ActionButton title="Keep this wording as a supplemental fact." action={() => act({ type: 'editSupplement', id: entry.id, text: text.trim() }, 'Saved.')}>Save wording</ActionButton>}
                <ActionButton title="Stop using this fact in kits." action={() => act({ type: 'dismissSupplement', id: entry.id }, 'Dismissed.')}>Dismiss</ActionButton>
            </div>
            {entry.error && <p className="meta" role="alert">Last merge failed: {entry.error}</p>}
            {merging && <p className="meta" role="status">Merge started{entry.section ? ` under "${entry.section}"` : ''}. If it doesn't finish, look at the merge-master run on GitHub, then try again.</p>}
        </li>
    );
}

// The answers a proposal covers, as the reviewer asked them.
function Sources({ answers }: { answers: SupplementEntry[] }) {
    return (
        <Fold className="group" title={<>From {answers.length === 1 ? '1 answer' : `${answers.length} answers`}</>}>
            <ul className="plain tidy-sources">
                {answers.map((a) => <li key={a.id}>{a.question && <p className="meta">Asked: {a.question}</p>}<p>{a.text}</p>{a.kit && <p className="muted small">{a.kit}</p>}</li>)}
            </ul>
        </Fold>
    );
}

const TIDY_HEAD = { master: 'Fold into one fact', kit: 'Only for their own kit', drop: 'Drop' };

// One tidy proposal. Accepting folds, scopes or drops its answers in the same write (acceptTidy).
function Proposal({ entry, answers, sections }: { entry: SupplementEntry; answers: SupplementEntry[]; sections: string[] }) {
    const act = useAct();
    const ask = useConfirm();
    const [text, setText] = useState(entry.text);
    const [picked, setSection] = useState('');
    const section = picked || (entry.section && sections.includes(entry.section) ? entry.section : sections[0] ?? '');
    const accept = (body: Record<string, unknown>, done: string) => act({ type: 'acceptTidy', id: entry.id, ...body }, done);
    const dismiss = <ActionButton title="Leave these answers as they are." action={() => act({ type: 'dismissSupplement', id: entry.id }, 'Dismissed. The answers stay as they were.')}>Dismiss</ActionButton>;
    return (
        <li className="card stack">
            <h3>{TIDY_HEAD[entry.tidy ?? 'master']}</h3>
            {entry.tidy === 'master' ? <>
                <textarea rows={3} aria-label="The fact, as it will read in your master resume" value={text} onChange={(e) => setText(e.target.value)} />
                {entry.conflict && <p className="tidy-conflict" role="note">Your answers differ: {entry.conflict}</p>}
                <div className="row">
                    <span className="row">Add under <Choice label="Heading to add under" value={section} onChange={setSection} options={sections.map((s) => ({ value: s, label: s }))} /></span>
                    <ActionButton
                        className="primary"
                        disabled={!section || !text.trim()}
                        title="Adds this line to master-resume.md under that heading. The answers it replaces stop going to kits."
                        action={async () => { if (await ask(`Add this line to master-resume.md under "${section}"?`)) await accept({ mode: 'master', section, text: text.trim() }, 'Merging. The line lands in master-resume.md in a minute.'); }}
                    >Add to master</ActionButton>
                    <ActionButton disabled={!text.trim()} title="Kits get this one fact instead of the answers. The master doesn't change." action={() => accept({ mode: 'fact', text: text.trim() }, 'Saved as one fact.')}>Keep as one fact</ActionButton>
                    {dismiss}
                </div>
            </> : <>
                <p>{entry.why}</p>
                <div className="row">
                    {entry.tidy === 'kit'
                        ? <ActionButton className="primary" title="Each answer goes only to the kit it was asked for." action={() => accept({}, 'Done. Each goes only to its own kit.')}>Only for their kit</ActionButton>
                        : <ActionButton className="primary" title="Kits stop getting these answers." action={() => accept({}, 'Dropped.')}>Drop them</ActionButton>}
                    {dismiss}
                </div>
            </>}
            {entry.error && <p className="meta" role="alert">Last merge failed: {entry.error}</p>}
            <Sources answers={answers} />
        </li>
    );
}

export function MasterPage() {
    const { data: facts = [], isPending } = useSupplement();
    const { data: sections = [] } = useSections();
    const act = useAct();
    const tidying = useTidying();
    const [added, setAdded] = useState('');
    if (isPending) return <Loading />;
    const { proposals, answers } = waiting(facts) as { proposals: SupplementEntry[]; answers: SupplementEntry[] };
    const live = answers.sort((a, b) => b.at.localeCompare(a.at));
    const byId = new Map(facts.map((f) => [f.id, f]));
    const tidyOrder = { master: 0, kit: 1, drop: 2 };
    const sorted = proposals.sort((a, b) => tidyOrder[a.tidy ?? 'master'] - tidyOrder[b.tidy ?? 'master'] || (b.from?.length ?? 0) - (a.from?.length ?? 0));
    const done = facts.filter((f) => f.status === 'merged').sort((a, b) => b.at.localeCompare(a.at));
    return (
        <main className="page">
            <div className="head">
                <h1>Master</h1>
                <p className="muted">Facts you supplied outside master-resume.md. Kits use them as true until you add one to the master or dismiss it.</p>
                <ActionButton title="A model folds repeated answers into one fact each and sorts out the rest. You decide each below. No web search." action={() => act({ type: 'run', workflow: 'tidy' }, 'Tidying. Proposals show here in a few minutes.')} disabled={tidying}>{tidying ? 'Tidying…' : 'Tidy answers'}</ActionButton>
                {tidying && <p className="meta" role="status"><span className="pulse" aria-hidden="true" />Tidying your answers. Proposals show here in a few minutes.</p>}
            </div>
            <section className="card stack" aria-label="Add a fact">
                <h3>Add a fact</h3>
                <textarea rows={2} aria-label="A true fact about your work" placeholder="A true fact the master doesn't say yet" value={added} onChange={(e) => setAdded(e.target.value)} />
                <div className="row"><ActionButton disabled={!added.trim()} action={async () => { if (await act({ type: 'addSupplement', text: added.trim() }, 'Saved. Kits will use it.')) setAdded(''); }}>Save fact</ActionButton></div>
            </section>
            {!!sorted.length && <>
                <h2 className="group-label">Tidy proposals<span className="n">{sorted.length}</span></h2>
                <ul className="plain tidy-list">{sorted.map((p) => <Proposal key={p.id} entry={p} sections={sections} answers={(p.from ?? []).flatMap((id) => byId.get(id) ?? [])} />)}</ul>
            </>}
            <h2 className="group-label">Waiting for a decision<span className="n">{live.length}</span></h2>
            {live.length ? <ul className="plain">{live.map((f) => <Fact key={f.id} entry={f} sections={sections} />)}</ul> : <p className="empty">Nothing waiting.</p>}
            {!sections.length && <p className="meta">No headings are listed in data/master-sections.json, so nothing can be added to the master yet.</p>}
            <MasterPreview />
            {!!done.length && (
                <Fold className="group" heading="h2" title={<>Added to the master<span className="n">{done.length}</span></>}>
                    <ul className="plain">{done.map((f) => <li key={f.id}>{f.text} <span className="muted small">under {f.section}</span></li>)}</ul>
                </Fold>
            )}
        </main>
    );
}
