import { DurableObject } from 'cloudflare:workers';
import { sendPush } from './push.js';
import { njTime, rangFor } from './time.js';

const TITLE = 'Time to pray';
const WAITING_MS = 12 * 3600e3; // a bell can still be answered this long after it rang
const FROM_FRIEND = 'A reminder from your friend';
const PRAYED = 'Peter prayed';
const MAX_PHONES = 3; // for Peter, and the same again for friends

// One object holds everything, so two friends pressing at once cannot both get past the limit.
export class Bell extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS days (n INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS rings (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, kind TEXT, hour INTEGER, at INTEGER, answered INTEGER);
      CREATE TABLE IF NOT EXISTS phones (endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS notes (k TEXT PRIMARY KEY, v TEXT);
    `);
    // Added after launch: phones saved before this belong to Peter.
    if (!this.sql.exec('PRAGMA table_info(phones)').toArray().some((c) => c.name === 'role'))
      this.sql.exec("ALTER TABLE phones ADD COLUMN role TEXT NOT NULL DEFAULT 'owner'");
  }

  one(query, ...args) { return this.sql.exec(query, ...args).toArray()[0] || null; }

  countPhones(role) { return this.one('SELECT COUNT(*) AS n FROM phones WHERE role = ?', role).n; }

  state(owner) {
    const out = {
      days: this.sql.exec('SELECT n FROM days ORDER BY n').toArray().map((r) => r.n),
      // What friends see: the last friend's bell, and the last time Peter said Amen.
      last: this.one("SELECT id, at, answered FROM rings WHERE kind = 'friend' ORDER BY seq DESC LIMIT 1"),
      amen: this.one("SELECT MAX(answered) AS t FROM rings WHERE kind != 'test'").t,
    };
    if (owner) {
      out.pending = this.one(
        'SELECT id, kind, hour, at FROM rings WHERE answered IS NULL AND at > ? ORDER BY seq DESC LIMIT 1', Date.now() - WAITING_MS);
      out.phones = this.countPhones('owner');
      out.friendPhones = this.countPhones('friend');
    }
    return out;
  }

  async ring(kind) {
    const now = Date.now();
    if (kind === 'friend') {
      const gap = Number(this.env.COOLDOWN_MINUTES) * 60e3;
      const last = this.one("SELECT at FROM rings WHERE kind = 'friend' ORDER BY seq DESC LIMIT 1");
      if (last && now - last.at < gap) return { ok: false, why: 'wait', retryMs: gap - (now - last.at) };
      const today = njTime(now).day;
      const count = this.sql.exec("SELECT at FROM rings WHERE kind = 'friend' AND at > ?", now - 86400e3)
        .toArray().filter((r) => njTime(r.at).day === today).length;
      if (count >= Number(this.env.MAX_RINGS_PER_DAY)) return { ok: false, why: 'limit' };
    } else {
      const last = this.one("SELECT at FROM rings WHERE kind = 'test' ORDER BY seq DESC LIMIT 1");
      if (last && now - last.at < 10e3) return { ok: false, why: 'wait', retryMs: 10e3 - (now - last.at) };
    }
    // Saved before sending, so a second press during the send is already limited.
    const id = crypto.randomUUID();
    this.sql.exec('INSERT INTO rings (id, kind, at) VALUES (?, ?, ?)', id, kind, now);
    const sent = await this.notify('owner', TITLE, kind === 'friend' ? FROM_FRIEND : undefined);
    if (!sent) {
      // Nothing reached a phone: say so, and do not use up the friend's turn.
      const hadPhone = this.countPhones('owner') > 0;
      this.sql.exec('DELETE FROM rings WHERE id = ?', id);
      return { ok: false, why: hadPhone ? 'failed' : 'nophone' };
    }
    return { ok: true, id, at: now };
  }

  // The automatic bell, only if no friend rang for this prayer. The id makes a repeated trigger harmless.
  async scheduled({ day, hour }, start) {
    const last = this.one("SELECT at FROM rings WHERE kind = 'friend' ORDER BY seq DESC LIMIT 1");
    if (last && rangFor(last.at, start)) return 'a friend already rang';
    const added = this.sql.exec(
      "INSERT OR IGNORE INTO rings (id, kind, hour, at) VALUES (?, 'clock', ?, ?) RETURNING seq", `clock-${day}-${hour}`, hour, Date.now()).toArray();
    if (!added.length) return 'already rang';
    return `reached ${await this.notify('owner', TITLE)} phone(s)`;
  }

  async notify(role, title, body) {
    const contact = this.one("SELECT v FROM notes WHERE k = 'origin'")?.v;
    const phones = this.sql.exec('SELECT endpoint, p256dh, auth FROM phones WHERE role = ?', role).toArray();
    const results = await Promise.all(phones.map(async (p) => {
      const r = await sendPush(p, { title, body }, contact, this.env);
      if (r === 'gone') this.sql.exec('DELETE FROM phones WHERE endpoint = ?', p.endpoint);
      return r;
    }));
    return results.filter((r) => r === 'sent').length;
  }

  // Answers the bell Peter was shown and any older one. A test never looks like a real Amen to friends.
  amen(id) {
    const r = this.one('SELECT seq, kind FROM rings WHERE id = ?', id);
    if (!r) return false;
    const answered = this.sql.exec(
      `UPDATE rings SET answered = ? WHERE answered IS NULL AND seq <= ? AND kind ${r.kind === 'test' ? '=' : '!='} 'test' RETURNING seq`, Date.now(), r.seq).toArray();
    // Once per Amen, even if it is sent twice. Peter does not wait for this to finish.
    if (answered.length && r.kind !== 'test') this.ctx.waitUntil(this.notify('friend', PRAYED));
    return true;
  }

  setDay(n, done) {
    this.sql.exec(done ? 'INSERT OR IGNORE INTO days (n) VALUES (?)' : 'DELETE FROM days WHERE n = ?', n);
  }

  addPhone(role, { endpoint, p256dh, auth }, origin) {
    // A friend can never take over or remove Peter's phone.
    this.sql.exec(
      `INSERT INTO phones (endpoint, p256dh, auth, at, role) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, at = excluded.at WHERE role = excluded.role`,
      endpoint, p256dh, auth, Date.now(), role);
    this.sql.exec(
      'DELETE FROM phones WHERE role = ?1 AND endpoint NOT IN (SELECT endpoint FROM phones WHERE role = ?1 ORDER BY at DESC LIMIT ?2)', role, MAX_PHONES);
    this.sql.exec("INSERT OR REPLACE INTO notes VALUES ('origin', ?)", origin);
  }

  removePhone(role, endpoint) { this.sql.exec('DELETE FROM phones WHERE endpoint = ? AND role = ?', endpoint, role); }
}
