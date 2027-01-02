import { expect, test } from 'vitest';
import { nextRunText } from './format';

// Tests pin TZ to America/New_York.
test('nextRunText names the soonest slot, with its day when over a day away', () => {
    const now = new Date('2027-01-02T12:30:00Z'); // a Saturday
    expect(nextRunText({ days: null, hours: [10, 16] }, now)).toBe('at 11am');
    expect(nextRunText({ days: null, hours: [10] }, now)).toBe('at 5am');
    expect(nextRunText({ days: [3], hours: [16] }, now)).toBe('Wed at 11am');
});
