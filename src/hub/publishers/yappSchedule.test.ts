import * as assert from 'assert';
import { describeSlot } from './yappSchedule';

// The same slot the live picker showed: Wednesday 2 December 2026, 6:45 AM.
assert.deepStrictEqual(describeSlot(new Date(2026, 11, 2, 6, 45)), {
  dayLabel: 'Wednesday, December 2nd, 2026',
  hour: '06',
  minutes: '45',
  meridiem: 'AM',
  chip: '2 Dec 2026, 6:45 AM'
});

// Midnight and noon on a 12-hour clock, and the odd ordinals (1st, 3rd, 11th to 13th, 21st, 22nd, 23rd).
assert.strictEqual(describeSlot(new Date(2026, 11, 2, 0, 5)).chip, '2 Dec 2026, 12:05 AM');
assert.strictEqual(describeSlot(new Date(2026, 11, 2, 12, 0)).chip, '2 Dec 2026, 12:00 PM');
assert.strictEqual(describeSlot(new Date(2026, 11, 2, 23, 59)).meridiem, 'PM');
const day = (n: number) => describeSlot(new Date(2026, 11, n, 9, 0)).dayLabel.split(' ')[2];
assert.deepStrictEqual([1, 3, 11, 12, 13, 21, 22, 23, 31].map(day), ['1st,', '3rd,', '11th,', '12th,', '13th,', '21st,', '22nd,', '23rd,', '31st,']);

console.log('yapp schedule tests passed');
