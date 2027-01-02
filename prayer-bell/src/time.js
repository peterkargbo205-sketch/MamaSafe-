const TZ = 'America/New_York';
export const PRAYER_HOURS = [6, 12, 15];

export function njTime(ms) {
  const o = {};
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  });
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = +p.value;
  return o;
}

// Friends ring first. The automatic bell waits this long after the prayer time.
export const WAIT_MS = 10 * 60e3;
// A friend who rings a little early has rung for this prayer too.
export const rangFor = (ringAt, prayerStart) => ringAt >= prayerStart - WAIT_MS;

// The prayer that starts at this moment, or null outside January 1 to 30, 2027.
export function prayerAt(ms) {
  const t = njTime(ms);
  if (t.year !== 2027 || t.month !== 1 || t.day > 30) return null;
  if (t.minute !== 0 || !PRAYER_HOURS.includes(t.hour)) return null;
  return { day: t.day, hour: t.hour };
}
