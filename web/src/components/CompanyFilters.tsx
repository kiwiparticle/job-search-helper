import { useDeferredValue, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Choice } from './ui';
import { fingerprintScore, OWNERSHIP_LABELS, shortOwnership, SIZE_BANDS, sizeBand } from '../format';
import type { Company } from '../model';
import { useVerticals } from '../data';
import { isVertical, OTHER_VERTICAL } from '../../../lib/companies.js';

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const any = { value: '', label: 'Any' };
const unknown = { value: 'unknown', label: 'Unknown' };
const MINS = [any, ...[2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 5 ? '5' : `${n}+` }))];
const SIZES = [any, ...SIZE_BANDS.map((b) => ({ value: b, label: b })), unknown];
const OWNERS = [any, ...OWNERSHIP_LABELS.map((l) => ({ value: l, label: l })), unknown];

// "Digital fabrication and CNC (CAD/CAM, …)" → "Digital fabrication and CNC".
export const shortVertical = (name: string) => name.replace(/\s*\(.*$/, '');
// The company's vertical when it is a current one (data/verticals.json or Other), else ''.
export function useVertical() {
    const names = (useVerticals().data ?? []).map((v) => v.name);
    return { names: [...names, OTHER_VERTICAL], of: (c: Company) => (c.vertical && isVertical(c.vertical, names) ? c.vertical : '') };
}

// The filter row Companies and Jobs share, kept in the URL: text, vertical, size band, ownership, minimum fit and fingerprint.
// `test` takes the row's fit (best fit on Companies, the job's on Jobs) and any extra text to search, like the role.
export function useCompanyFilters() {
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

    const test = (c: Company, fit?: number | null, text = '') =>
        (!q || fold([c.name, ...c.aliases, c.domain, text].join(' ')).includes(q))
        && (!vert || (shortVertical(vertical.of(c)) || 'unknown') === vert)
        && (!size || (sizeBand(c.size) || 'unknown') === size)
        && (!own || (shortOwnership(c.funding) || 'unknown') === own)
        && (!minFit || (fit ?? 0) >= minFit)
        && (!minFp || (fingerprintScore(c.fingerprint) ?? -1) >= minFp);

    const bar = (
        <>
            <input type="search" className="filter-q" aria-label="Search name or what they do" placeholder="Search" value={text} onChange={(e) => { setText(e.target.value); set('q', e.target.value || null); }} />
            <span className="small muted">Vertical</span><Choice label="Vertical" value={vert} onChange={(v) => set('vertical', v || null)}
                options={[any, ...vertical.names.map((n) => ({ value: shortVertical(n), label: shortVertical(n) })), unknown]} />
            <span className="small muted">Size</span><Choice label="Size" value={size} onChange={(v) => set('size', v || null)} options={SIZES} />
            <span className="small muted">Ownership</span><Choice label="Ownership" value={own} onChange={(v) => set('own', v || null)} options={OWNERS} />
            <span className="small muted">Fit</span><Choice label="Minimum fit" value={params.get('fit') ?? ''} onChange={(v) => set('fit', v || null)} options={MINS} />
            <span className="small muted">Fingerprint</span><Choice label="Minimum fingerprint" value={params.get('fp') ?? ''} onChange={(v) => set('fp', v || null)} options={MINS} />
        </>
    );
    return { test, bar };
}
