// Runs the built worker locally, with a pretend phone that decrypts what it is sent.
import { Miniflare, Response } from 'miniflare';
import { createECDH, createPublicKey, randomBytes, verify, webcrypto } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import * as ece from 'http_ece';

export const OWNER = 'owner-key-for-tests-only-123', FRIEND = 'friend-key-for-tests-only-12';
const dist = new URL('../dist/', import.meta.url);
const modules = readdirSync(dist).filter((f) => /\.(js|html|txt)$/.test(f)).sort((a) => (a === 'worker.js' ? -1 : 1))
  .map((f) => ({ type: f.endsWith('.js') ? 'ESModule' : 'Text', path: f, contents: readFileSync(new URL(f, dist), 'utf8') }));

export async function start({ cooldown = '5', max = '12', port } = {}) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const VAPID_PUBLIC = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const VAPID_PRIVATE = (await webcrypto.subtle.exportKey('jwk', pair.privateKey)).d;
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16);
  const phone = { endpoint: 'https://web.push.apple.com/fake', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  const got = [], ctl = { status: 201 };
  const mf = new Miniflare({
    port, modules,
    compatibilityDate: '2026-07-01',
    durableObjects: { BELL: { className: 'Bell', useSQLite: true } },
    assets: { directory: new URL('../public', import.meta.url).pathname, binding: 'ASSETS', routerConfig: { has_user_worker: true } },
    bindings: { OWNER_KEY: OWNER, FRIEND_KEY: FRIEND, VAPID_PUBLIC, VAPID_PRIVATE, COOLDOWN_MINUTES: cooldown, MAX_RINGS_PER_DAY: max },
    async outboundService(req) {
      if (ctl.status >= 400) return new Response('{"reason":"Test"}', { status: ctl.status });
      const [, t, k] = req.headers.get('authorization').match(/^vapid t=(.+), k=(.+)$/);
      const [h, c, s] = t.split('.');
      const raw = Buffer.from(k, 'base64url');
      const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
      got.push({
        signed: k === VAPID_PUBLIC && verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')),
        claims: JSON.parse(Buffer.from(c, 'base64url')), ttl: req.headers.get('ttl'), encoding: req.headers.get('content-encoding'),
        text: JSON.parse(ece.decrypt(Buffer.from(await req.arrayBuffer()), { version: 'aes128gcm', privateKey: ecdh, authSecret: auth })),
      });
      return new Response(null, { status: ctl.status });
    },
  });
  const base = (await mf.ready).origin;
  const call = async (who, path, method = 'GET', body) => {
    const r = await mf.dispatchFetch(`https://bell.test/${who === 'me' ? `me/${OWNER}` : `p/${FRIEND}`}/api/${path}`, { method, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const cron = async (iso) => (await mf.getWorker()).scheduled({ scheduledTime: new Date(iso), cron: '' });
  return { mf, base, phone, got, ctl, call, cron };
}
