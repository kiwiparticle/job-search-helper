import { fnv1a } from './postingId.js';
import { companyKey } from './keys.js';

// Parallel "judge all" (repo variable JUDGE_PARALLEL, search.yml): N chains run at once, each judging only the companies in its
// part, so no two runs judge the same role or write the same company. A part is "i/n", 1-based.
export const parseShard = (s) => {
    const m = String(s ?? '').match(/^(\d+)\/(\d+)$/);
    const [i, n] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
    return i >= 1 && i <= n && n <= 10 ? { i, n } : null;
};
export const inShard = (shard, company) => !shard || parseInt(fnv1a(companyKey(company)), 16) % shard.n === shard.i - 1;

// Decides whether a finished "judge all" batch should start another. Pure: bin/chain-next.js does the dispatch.
// Stops when nothing was judged (a failing model can't loop), nothing is left, or the batch budget is spent.
// `more` is the next batch's estimate for its title: the roles left at JUDGE_BATCH a batch, capped by the budget.
// Batches of 10: Sonnet's write-ups shrink as a batch grows (about 200 characters each at 10 roles, 95 at 30).
export const JUDGE_BATCH = 10;
export const CHAIN_BATCHES = 30;
export function nextBatch(report, route, chain, shard = '') {
    const left = Number(chain);
    const { judged = 0, left: remaining = 0 } = report?.sweep ?? {};
    if (!Number.isInteger(left) || left < 1 || judged < 1 || remaining < 1) return null;
    return { workflow: 'tracked', sweep_roles: String(JUDGE_BATCH), chain: String(left - 1), more: String(Math.min(left - 1, Math.ceil(remaining / JUDGE_BATCH) - 1)), searchers: route.searchers.join(','), reviewer: route.reviewer ?? 'each', ...(parseShard(shard) && { shard }) };
}
