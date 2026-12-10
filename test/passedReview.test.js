import test from 'node:test';
import assert from 'node:assert/strict';
import { worthAnotherLook } from '../lib/passedReview.js';

test('borderline and uncertain passes are highlighted without promoting known failures or all filter noise', () => {
    assert.equal(worthAnotherLook({ fit: 2, verdicts: { claude: 'Near misses' } }), true);
    assert.equal(worthAnotherLook({ verdicts: { claude: 'Near misses' } }), true);
    assert.equal(worthAnotherLook({ fit: 1, verdicts: { claude: 'Skip' } }), false);
    assert.equal(worthAnotherLook({ fit: 1, verdicts: { claude: 'Near misses' } }), false);
    assert.equal(worthAnotherLook({ filteredBy: 3, filterReason: 'title has an excluded word' }), false);
    assert.equal(worthAnotherLook({ triage: { keep: false, fit: 4, reason: 'maybe' } }), true);
});
