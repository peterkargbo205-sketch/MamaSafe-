import test from 'node:test';
import assert from 'node:assert/strict';
import { start, OWNER } from './harness.js';
import { prayerAt, rangFor } from '../src/time.js';

async function run(opts, fn) { const h = await start(opts); try { await fn(h); } finally { await h.mf.dispose(); } }

test('friend bell reaches the phone, encrypted and signed, and Amen comes back', () => run({}, async ({ call, phone, got }) => {
  assert.equal((await call('p', 'ring', 'POST')).body.why, 'nophone');
  assert.equal((await call('me', 'phone', 'PUT', phone)).status, 200);
  const r = await call('p', 'ring', 'POST');
  assert.equal(r.status, 200);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].text, { title: 'Time to pray', body: 'A reminder from your friend' });
  assert.equal(got[0].signed, true);
  assert.equal(got[0].claims.aud, 'https://web.push.apple.com');
  assert.equal(got[0].claims.sub, 'https://bell.test');
  assert.ok(got[0].claims.exp - Date.now() / 1000 < 86400);
  assert.equal((await call('p', 'state')).body.last.answered, null);
  const { pending } = (await call('me', 'state')).body;
  assert.equal(pending.id, r.body.id);
  await call('me', 'amen', 'POST', { id: pending.id });
  assert.ok((await call('p', 'state')).body.last.answered > 0);
  assert.equal((await call('me', 'state')).body.pending, null);
}));

test('pressing again is limited, even for many presses at once', () => run({}, async ({ call, phone, got }) => {
  await call('me', 'phone', 'PUT', phone);
  const all = await Promise.all(Array.from({ length: 20 }, () => call('p', 'ring', 'POST')));
  assert.equal(all.filter((r) => r.status === 200).length, 1);
  assert.equal(all.filter((r) => r.status === 429).length, 19);
  assert.equal(got.length, 1);
}));

test('daily limit', () => run({ cooldown: '0', max: '3' }, async ({ call, phone, got }) => {
  await call('me', 'phone', 'PUT', phone);
  for (let i = 0; i < 3; i++) assert.equal((await call('p', 'ring', 'POST')).status, 200);
  assert.equal((await call('p', 'ring', 'POST')).body.why, 'limit');
  assert.equal(got.length, 3);
}));

test('a failed send is reported and does not use up the turn', () => run({}, async ({ call, phone, ctl }) => {
  await call('me', 'phone', 'PUT', phone);
  ctl.status = 403;
  assert.equal((await call('p', 'ring', 'POST')).body.why, 'failed');
  ctl.status = 201;
  assert.equal((await call('p', 'ring', 'POST')).status, 200);
  ctl.status = 410;
  await call('me', 'ring', 'POST');
  assert.equal((await call('me', 'state')).body.phones, 0);
}));

test('only Peter can change days, Amen or phones, and friends never see his key', () => run({}, async ({ mf, call }) => {
  for (const [p, m, b] of [['day', 'PUT', { n: 1, done: true }], ['amen', 'POST', { id: 'x' }], ['day', 'PUT', {}]])
    assert.equal((await call('p', p, m, b)).status, 403);
  await call('me', 'day', 'PUT', { n: 4, done: true });
  await call('me', 'day', 'PUT', { n: 2, done: true });
  await call('me', 'day', 'PUT', { n: 4, done: false });
  assert.equal((await call('me', 'day', 'PUT', { n: 31, done: true })).status, 400);
  const s = await call('p', 'state');
  assert.deepEqual(s.body.days, [2]);
  assert.ok(!JSON.stringify(s.body).includes(OWNER));
  assert.equal(s.body.pending, undefined);
  for (const p of ['/', '/me/', '/me/wrong-key-wrong-key-wrong-key/', '/p/' + OWNER + '/', '/p/' + OWNER + '/api/state'])
    assert.equal((await mf.dispatchFetch('https://bell.test' + p)).status, 404, p);
}));

test('Amen tells the friend, once, and friends cannot touch Peter\'s phone', () => run({}, async ({ call, phone, got, cron }) => {
  const friendPhone = { ...phone, endpoint: 'https://fcm.googleapis.com/fcm/send/friend' };
  await call('me', 'phone', 'PUT', phone);
  assert.equal((await call('p', 'phone', 'PUT', friendPhone)).status, 200);
  assert.equal((await call('p', 'phone', 'PUT', { ...phone, endpoint: 'https://evil.example/x' })).status, 400);
  await call('p', 'phone', 'PUT', phone); await call('p', 'phone', 'DELETE', { endpoint: phone.endpoint });
  const s = (await call('me', 'state')).body;
  assert.equal(s.phones, 1); assert.equal(s.friendPhones, 1);
  const wait = () => new Promise((r) => setTimeout(r, 300));
  const r = await call('p', 'ring', 'POST');
  assert.equal(got.length, 1);
  await call('me', 'amen', 'POST', { id: r.body.id }); await call('me', 'amen', 'POST', { id: r.body.id }); await wait();
  assert.equal(got.length, 2);
  assert.deepEqual(got[1].text, { title: 'Peter prayed' });
  assert.equal(got[1].claims.aud, 'https://fcm.googleapis.com');
  await cron('2027-01-30T20:10:00Z');
  await call('me', 'amen', 'POST', { id: 'clock-30-15' }); await wait();
  assert.deepEqual(got.slice(2).map((g) => g.text.title), ['Time to pray', 'Peter prayed']);
  const t = await call('me', 'ring', 'POST');
  await call('me', 'amen', 'POST', { id: t.body.id }); await wait();
  assert.equal(got.length, 5);
}));

test('a test bell is invisible to friends', () => run({}, async ({ call, phone }) => {
  await call('me', 'phone', 'PUT', phone);
  const r = await call('me', 'ring', 'POST');
  await call('me', 'amen', 'POST', { id: r.body.id });
  const s = (await call('p', 'state')).body;
  assert.equal(s.last, null); assert.equal(s.amen, null);
}));

test('automatic bell rings once per prayer time', () => run({}, async ({ call, phone, got, cron }) => {
  await call('me', 'phone', 'PUT', phone);
  await cron('2027-01-01T11:10:00Z'); await cron('2027-01-01T11:10:00Z');
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].text, { title: 'Time to pray' });
  await cron('2027-01-31T11:10:00Z'); await cron('2028-01-01T11:10:00Z');
  assert.equal(got.length, 1);
  await cron('2027-01-30T20:10:00Z');
  assert.equal(got.length, 2);
}));

test('the automatic bell stays quiet when a friend already rang', () => run({}, async ({ call, phone, got, cron }) => {
  await call('me', 'phone', 'PUT', phone);
  await call('p', 'ring', 'POST');
  assert.equal(got.length, 1);
  await cron('2027-01-01T11:10:00Z'); // the friend's bell above is later than this prayer's start
  assert.equal(got.length, 1);
  const six = Date.UTC(2027, 0, 5, 11), min = 60e3;
  assert.equal(rangFor(six + 4 * min, six), true);
  assert.equal(rangFor(six - 5 * min, six), true);
  assert.equal(rangFor(six - 30 * min, six), false);
}));

test('a friend bell that never reached the phone does not silence the automatic bell', () => run({}, async ({ call, phone, got, ctl, cron }) => {
  await call('me', 'phone', 'PUT', phone);
  ctl.status = 403; await call('p', 'ring', 'POST'); ctl.status = 201;
  await cron('2027-01-01T11:10:00Z');
  assert.equal(got.length, 1);
}));

test('exactly 90 automatic bells, at 6, 12 and 3 New Jersey time', () => {
  const hits = [];
  for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2028, 2, 1); t += 3600e3) if (prayerAt(t)) hits.push(t);
  assert.equal(hits.length, 90);
  assert.equal(new Date(hits[0]).toISOString(), '2027-01-01T11:00:00.000Z');
  assert.equal(new Date(hits[89]).toISOString(), '2027-01-30T20:00:00.000Z');
  // and the trigger in wrangler.jsonc fires at each of them
  for (const t of hits) assert.ok([11, 17, 20].includes(new Date(t).getUTCHours()));
});
