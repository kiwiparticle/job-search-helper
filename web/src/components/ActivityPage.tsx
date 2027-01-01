import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { postingsOf } from '../../../lib/tags.js';
import { useCompanies, usePostings } from '../data';
import { clockText, dayText, eventDay } from '../format';
import type { Company, Posting } from '../model';
import { CompanyLink } from './CompanyLink';
import { Button, Choice, Loading } from './ui';

// Every company's event log in one list, newest first. Events before 2026-12-13 have no `by`: the run ones are told by
// their text (re-check scores, boards found), the rest are the owner's. They also have no time, so a day keeps their order.
const RUN_TEXT = /^(Re-check|Found jobs board)/;
const WHO = [['mine', 'Mine'], ['runs', 'Runs'], ['all', 'All']] as const;
const FIRST = 200;

type Row = { key: string; date: string; at?: string; mine: boolean; text: string; why?: string; postingId?: string; company: Company; lower: string };

// An event with no postingId (older ones, or actions that don't record it) links to the job whose title it names:
// the company's job entries and applications first, then its postings, longest title first so "Senior Engineer"
// beats "Engineer". Only companies with events are indexed.
function jobFinder(c: Company, postings: Posting[]): (text: string) => string | undefined {
    const seen = new Set<string>();
    const roles = [
        ...Object.entries(c.jobs ?? {}).map(([id, j]) => ({ id, role: j.role })),
        ...(c.applications ?? []).flatMap((a) => (a.postingId ? [{ id: a.postingId, role: a.role }] : [])),
        ...postings.map((p) => ({ id: p.id, role: p.role })),
    ].flatMap(({ id, role }) => {
        const lower = role?.trim().toLowerCase();
        if (!lower || lower.length < 4 || seen.has(lower)) return [];
        seen.add(lower);
        return [{ id, lower }];
    }).sort((a, b) => b.lower.length - a.lower.length);
    return (text) => { const t = text.toLowerCase(); return roles.find((r) => t.includes(r.lower))?.id; };
}

function activityRows(companies: Company[], postings: Posting[]): Row[] {
    const of = postingsOf(postings);
    const rows = companies.flatMap((c) => {
        if (!c.events?.length) return [];
        const find = jobFinder(c, of(c));
        return c.events.map((e, i) => ({
        key: `${c.key}:${i}`, date: eventDay(e), at: e.at, mine: e.by ? e.by === 'owner' : !e.run && !RUN_TEXT.test(e.text),
        text: e.text, why: e.why, postingId: e.postingId ?? find(e.text), company: c, lower: `${c.name} ${e.text} ${e.why ?? ''}`.toLowerCase(), i,
        }));
    });
    // Newest day first; within a day, timed events by time, untimed ones (older) after, each company's own order kept.
    return rows.sort((a, b) => b.date.localeCompare(a.date) || (b.at ?? '').localeCompare(a.at ?? '') || b.i - a.i);
}

export function ActivityPage() {
    const { data, isPending, isLoadingError: isError } = useCompanies();
    const { data: postings } = usePostings();
    const [params, setParams] = useSearchParams();
    const who = params.get('who') ?? 'mine';
    const [text, setText] = useState('');
    const q = useDeferredValue(text.trim().toLowerCase());
    const [showAll, setShowAll] = useState(false);
    const all = useMemo(() => activityRows(data ?? [], postings ?? []), [data, postings]);
    const rows = useMemo(() => all.filter((r) => (who === 'all' || r.mine === (who === 'mine')) && (!q || r.lower.includes(q))), [all, who, q]);
    if (isPending) return <Loading />;
    if (isError) return <p className="empty" role="alert">Couldn't load this. Reload to try again.</p>;

    const shown = showAll ? rows : rows.slice(0, FIRST);
    const days = shown.reduce<[string, Row[]][]>((out, r) => {
        if (out.at(-1)?.[0] === r.date) out.at(-1)![1].push(r); else out.push([r.date, [r]]);
        return out;
    }, []);
    return (
        <>
            <div className="head"><h1>Activity</h1><p className="muted">What you and the runs did, newest first.</p></div>
            <div className="chips">
                <Choice label="Whose" value={who} onChange={(v) => setParams(v === 'mine' ? {} : { who: v }, { replace: true })}
                    options={WHO.map(([value, label]) => ({ value, label }))} />
                <input type="search" className="activity-search" aria-label="Search activity" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            {!rows.length ? <p className="empty">Nothing matches.</p> : days.map(([date, list]) => (
                <section key={date} className="activity-day" aria-label={dayText(date)}>
                    <h2 className="small bucket-head">{dayText(date)}</h2>
                    <ul className="activity-list">
                        {list.map((r) => (
                            <li key={r.key}>
                                <span className="muted small activity-time">{r.at ? clockText(new Date(r.at)) : ''}</span>
                                <CompanyLink company={r.company}><strong>{r.company.name}</strong></CompanyLink>
                                <span>{r.postingId ? <Link to={`/jobs/${r.postingId}`}>{r.text}</Link> : r.text}{r.why && <span className="muted"> · {r.why}</span>}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
            {!showAll && rows.length > FIRST && <p className="more-rows"><Button type="button" onClick={() => setShowAll(true)}>Show all {rows.length.toLocaleString('en-US')}</Button></p>}
        </>
    );
}
