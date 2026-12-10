import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanProfile, profileSlots } from '../lib/profile.js';

test('every model receives decision precedence from current settings, not a hardcoded owner floor', () => {
    const slots = profileSlots(cleanProfile({ payFloor: 123456, currency: 'EUR', location: 'Remote from France', exclusions: 'Weapons' }));
    assert.match(slots.PROFILE_DECISION_RULES, /123,456 EUR/);
    assert.match(slots.PROFILE_DECISION_RULES, /Remote from France/);
    assert.match(slots.PROFILE_DECISION_RULES, /Weapons/);
    assert.match(slots.PROFILE_DECISION_RULES, /Unknown/);
    assert.match(slots.PROFILE_DECISION_RULES, /base salary/);
    assert.equal(profileSlots(cleanProfile({})).PROFILE_EXCLUSIONS, 'Use the explicit exclusions in the owner instructions.');
});
