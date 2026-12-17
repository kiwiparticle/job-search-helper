import { Popover } from '@base-ui/react/popover';
import { cloneElement, Fragment, isValidElement, useState, type ReactElement, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Check, Tip } from './ui';

export type Column<T> = {
    id: string;
    label: string;
    cell: (row: T) => ReactNode;
    // The value the column sorts on; null sorts last both ways.
    sort: (row: T) => number | string | null;
    asc?: boolean; // first click sorts low to high (text A→Z); otherwise highest first
    fixed?: boolean; // always shown
    hide?: boolean; // hidden until picked
};

// Only the owner's picks are stored, so a column added later still starts as its `hide` says.
const readPicks = (key: string): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(key) ?? '{}'); } catch { return {}; } };

// A sortable table's columns: sort lives in the URL (?sort=, ?rev=1 flips it), shown columns per device in localStorage.
export function useTable<T>(name: string, columns: Column<T>[], defaultSort: string) {
    const [params, setParams] = useSearchParams();
    const storeKey = `cols-${name}`;
    const [picks, setPicks] = useState(() => readPicks(storeKey));
    const isShown = (c: Column<T>) => c.fixed || (picks[c.id] ?? !c.hide);
    const fallback = columns.find((c) => c.id === defaultSort)!;
    const by = columns.find((c) => c.id === params.get('sort')) ?? fallback;
    const asc = Boolean(by.asc) !== (params.get('rev') === '1');

    const compare = (col: Column<T>, up: boolean) => (a: T, b: T) => {
        const x = col.sort(a), y = col.sort(b);
        if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
        const d = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y;
        return up ? d : -d;
    };
    // Ties fall back to the default sort.
    const sort = (rows: T[]) => { const main = compare(by, asc), tie = compare(fallback, Boolean(fallback.asc)); return [...rows].sort((a, b) => main(a, b) || tie(a, b)); };

    const pick = (id: string) => setParams((p) => {
        const flip = id === by.id && !p.has('rev');
        if (id === defaultSort) p.delete('sort'); else p.set('sort', id);
        if (flip) p.set('rev', '1'); else p.delete('rev');
        return p;
    }, { replace: true });
    const toggle = (id: string, show: boolean) => {
        const next = { ...picks, [id]: show };
        setPicks(next);
        try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* private window */ }
    };

    const shown = columns.filter(isShown);
    // A row's shown cells, each tagged with its column name: phone card rows (`.cards`) print it beside the value.
    const cells = (row: T) => shown.map((c) => {
        const td = c.cell(row);
        return isValidElement(td) ? cloneElement(td as ReactElement<{ 'data-label'?: string }>, { key: c.id, 'data-label': c.label }) : <Fragment key={c.id}>{td}</Fragment>;
    });
    const head = (
        <tr>{shown.map((c) => (
            <th key={c.id} scope="col" aria-sort={by.id === c.id ? (asc ? 'ascending' : 'descending') : undefined}>
                <button type="button" className="th-sort" onClick={() => pick(c.id)}>{c.label}{by.id === c.id ? (asc ? ' ↑' : ' ↓') : ''}</button>
            </th>
        ))}</tr>
    );
    const picker = (
        <Popover.Root>
            <Tip text="Choose which columns this table shows"><Popover.Trigger className="menu-trigger">Columns ▾</Popover.Trigger></Tip>
            <Popover.Portal>
                <Popover.Positioner className="pop-pos" sideOffset={6} align="end">
                    <Popover.Popup className="menu col-menu" aria-label="Columns">
                        {columns.filter((c) => !c.fixed).map((c) => <Check key={c.id} checked={isShown(c)} onChange={(on) => toggle(c.id, on)}>{c.label}</Check>)}
                    </Popover.Popup>
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
    return { shown, cells, sort, head, picker };
}
