// Labels Yapp's schedule picker uses for a given moment (mapped from the live composer, 2026-11-21):
// day buttons are named like "Wednesday, December 2nd, 2026", the hour and minute boxes take two digits on a 12-hour
// clock, AM/PM is a separate choice, and the composer then shows "Posting on 2 Dec 2026, 6:45 AM".
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const ordinal = (n: number): string => {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10 > 3 ? 0 : n % 10]}`;
};

export function describeSlot(when: Date) {
  const hour12 = when.getHours() % 12 || 12;
  const minutes = String(when.getMinutes()).padStart(2, '0');
  const meridiem = when.getHours() < 12 ? 'AM' : 'PM';
  return {
    dayLabel: `${WEEKDAYS[when.getDay()]}, ${MONTHS[when.getMonth()]} ${ordinal(when.getDate())}, ${when.getFullYear()}`,
    hour: String(hour12).padStart(2, '0'),
    minutes,
    meridiem,
    chip: `${when.getDate()} ${MONTHS[when.getMonth()].slice(0, 3)} ${when.getFullYear()}, ${hour12}:${minutes} ${meridiem}`
  };
}
