import { useState, type ReactNode } from 'react';
import { EACH, NONE, andList, fitsBudget, reviewerOptions, resolveReviewer, searchDefaults, serverReviewer, useModels } from '../models';
import { Check, Choice } from './ui';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export type ModelPick = { searchers?: string[]; reviewer?: string };

// A checkbox per searcher and the reviewer picker, with their note. `pick` holds only what differs from the registry
// defaults, so leaving them untouched sends nothing extra.
export function useSearchModels(workflow?: string): { fields: ReactNode; pick: ModelPick } {
    const [pick, setPick] = useState<{ searchers?: string[]; reviewer?: string }>({});
    const { models, defaults: all, label } = useModels();
    const defaults = { search: searchDefaults(all, workflow) };
    // Route order is priority order (first searcher with a value wins), so a newly ticked model goes last.
    const searchers = pick.searchers ?? defaults.search.searchers;
    const sole = searchers.length === 1 ? searchers[0] : null; // the one searcher, who may not also review
    const reviewer = resolveReviewer(pick.reviewer, defaults.search.reviewer, sole);
    const toggle = (id: string, on: boolean) => setPick({ ...pick, searchers: on ? [...searchers, id] : searchers.filter((s) => s !== id) });

    const fit = (m: (typeof models)[number]) => fitsBudget(m, 'search');
    const option = (m: (typeof models)[number], blocked?: boolean) => {
        const f = fit(m);
        return { value: m.id, label: f.ok ? m.label : `${m.label} (${f.why})`, disabled: !f.ok || blocked };
    };
    const used = [...new Set([...searchers, ...(reviewer === NONE || reviewer === EACH ? [] : [reviewer])])];
    const review = reviewer === NONE ? ' Nothing reviews the finds.'
        : reviewer === EACH ? ' A find only one model made is reviewed by the others.' : '';
    const note = `Uses ${andList(used.map(label))}.${review}`;

    const pickOut: ModelPick = {
        ...(!same(searchers, defaults.search.searchers) && { searchers }),
        ...(reviewer !== serverReviewer(defaults.search.reviewer, sole) && { reviewer }),
    };
    const fields = (
        <>
            <fieldset><legend>Searchers</legend>
                {models.map((m) => {
                    const on = searchers.includes(m.id);
                    const rest = searchers.filter((s) => s !== m.id);
                    // Unticking can't leave no searcher, or leave the reviewer as the sole searcher.
                    const locked = on && (rest.length === 0 || (rest.length === 1 && rest[0] === reviewer));
                    const f = fit(m);
                    return <Check key={m.id} checked={on} disabled={(!on && !f.ok) || locked} onChange={(c) => toggle(m.id, c)}>
                        {f.ok ? m.label : `${m.label} (${f.why})`}</Check>;
                })}
            </fieldset>
            <label>Reviewer
                <Choice label="Reviewer" value={reviewer} onChange={(v) => setPick({ ...pick, reviewer: v })}
                    options={[...reviewerOptions(sole), ...models.map((m) => option(m, m.id === sole))]} />
            </label>
            <p className="muted small" role="note">{note}</p>
        </>
    );
    return { fields, pick: pickOut };
}
