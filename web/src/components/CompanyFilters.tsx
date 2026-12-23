import { Menu } from '@base-ui/react/menu';
import { useDeferredValue, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Choice } from './ui';
import { fingerprintScore, glassdoorRating, hasNotes, OWNERSHIP_LABELS, shortOwnership, SIZE_BANDS, sizeBand } from '../format';
import type { Company } from '../model';
import { useVerticals } from '../data';
import { isVertical, OTHER_VERTICAL } from '../../../lib/companies.js';

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const any = { value: '', label: 'Any' };
const unknown = { value: 'unknown', label: 'Unknown' };
const MINS = [any, ...[2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 5 ? '5' : `${n}+` }))];
const SIZES = [any, ...SIZE_BANDS.map((b) => ({ value: b, label: b })), unknown];
const GLASSDOOR = [any, ...['3', '3.5', '4', '4.5'].map((n) => ({ value: n, label: `${n}+` }))];
const NOTES = [any, { value: 'yes', label: 'Has notes' }, { value: 'no', label: 'No notes' }];
const POSTINGS = [any, { value: 'current', label: 'Current' }, { value: 'past', label: 'Past only' }, { value: 'none', label: 'None' }];
const OWNERS = [any, ...OWNERSHIP_LABELS.map((l) => ({ value: l, label: l })), unknown];

// "Digital fabrication and CNC (CAD/CAM, …)" → "Digital fabrication and CNC".
export const shortVertical = (name: string) => name.replace(/\s*\(.*$/, '');
// The company's vertical when it is a current one (data/verticals.json or Other), else ''.
export function useVertical() {
    const names = (useVerticals().data ?? []).map((v) => v.name);
    return { names: [...names, OTHER_VERTICAL], of: (c: Company) => (c.vertical && isVertical(c.vertical, names) ? c.vertical : '') };
}

// The filter row Companies and Jobs share, kept in the URL: text, vertical, size band, ownership, minimum fit, fingerprint
// and Glassdoor rating, and whether the owner wrote notes.
// `test` takes the row's fit (best fit on Companies, the job's on Jobs) and any extra text to search, like the role.
// `postingsState` says whether a company has a relevant job now, only had one before, or never did; only Companies passes it.
export function useCompanyFilters(postingsState?: (c: Company) => 'current' | 'past' | 'none') {
    const [params, setParams] = useSearchParams();
    const set = (name: string, value: string | null) => setParams((p) => { if (value) p.set(name, value); else p.delete(name); return p; }, { replace: true });
    // The box keeps its own text: the router applies URL changes in a transition, so a box fed from the URL drops
    // keys typed while a long list renders. The list filters on a deferred copy, so typing stays quick.
    const [text, setText] = useState(params.get('q') ?? '');
    const q = fold(useDeferredValue(text));
    const size = params.get('size') ?? '';
    const own = params.get('own') ?? '';
    const vert = params.get('vertical') ?? '';
    const vertical = useVertical();
    const minFit = Number(params.get('fit') ?? 0);
    const minFp = Number(params.get('fp') ?? 0);
    const minGd = Number(params.get('gd') ?? 0);
    const notes = params.get('notes') ?? '';
    const jobs = postingsState ? params.get('postings') ?? '' : '';
    // Filters show only once added (or set in the URL): [URL key, chip word, picker label, options].
    const [added, setAdded] = useState<string[]>([]);
    const defs: [string, string, string, { value: string; label: string }[]][] = [
        ['vertical', 'Vertical', 'Vertical', [any, ...vertical.names.map((n) => ({ value: shortVertical(n), label: shortVertical(n) })), unknown]],
        ['size', 'Size', 'Size', SIZES],
        ['own', 'Ownership', 'Ownership', OWNERS],
        ['fit', 'Fit', 'Minimum fit', MINS],
        ['fp', 'Fingerprint', 'Minimum fingerprint', MINS],
        ['gd', 'Glassdoor', 'Minimum Glassdoor rating', GLASSDOOR],
        ['notes', 'Notes', 'Notes', NOTES],
        ...(postingsState ? [['postings', 'Postings', 'Postings', POSTINGS] as [string, string, string, typeof POSTINGS]] : []),
    ];
    const shown = defs.filter(([k]) => params.get(k) || added.includes(k));
    const left = defs.filter(([k]) => !shown.some(([s]) => s === k));

    const test = (c: Company, fit?: number | null, text = '') =>
        (!q || fold([c.name, ...c.aliases, c.domain, text].join(' ')).includes(q))
        && (!vert || (shortVertical(vertical.of(c)) || 'unknown') === vert)
        && (!size || (sizeBand(c.size) || 'unknown') === size)
        && (!own || (shortOwnership(c.funding) || 'unknown') === own)
        && (!minFit || (fit ?? 0) >= minFit)
        && (!minFp || (fingerprintScore(c.fingerprint) ?? -1) >= minFp)
        && (!minGd || (glassdoorRating(c.culture) ?? 0) >= minGd)
        && (!notes || hasNotes(c) === (notes === 'yes'))
        && (!jobs || postingsState?.(c) === jobs);

    const bar = (
        <>
            <input type="search" className="filter-q" aria-label="Search name or what they do" placeholder="Search" value={text} onChange={(e) => { setText(e.target.value); set('q', e.target.value || null); }} />
            {shown.map(([k, word, label, options]) => (
                <span key={k} className="filter-chip">
                    <span className="small muted">{word}</span>
                    <Choice label={label} value={params.get(k) ?? ''} onChange={(v) => set(k, v || null)} options={options} />
                    <button type="button" className="filter-x" aria-label={`Remove the ${word.toLowerCase()} filter`} onClick={() => { set(k, null); setAdded((a) => a.filter((x) => x !== k)); }}>×</button>
                </span>
            ))}
            {left.length > 0 && (
                <Menu.Root>
                    <Menu.Trigger className="filter-add">+ Filter</Menu.Trigger>
                    <Menu.Portal>
                        <Menu.Positioner className="pop-pos" sideOffset={6} align="start">
                            <Menu.Popup className="menu">
                                {left.map(([k, word]) => <Menu.Item key={k} className="menu-item" onClick={() => setAdded((a) => [...a, k])}>{word}</Menu.Item>)}
                            </Menu.Popup>
                        </Menu.Positioner>
                    </Menu.Portal>
                </Menu.Root>
            )}
        </>
    );
    return { test, bar };
}
