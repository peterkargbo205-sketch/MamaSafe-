import page from './page.html';
import { unb64 } from './push.js';
import { prayerAt, WAIT_MS } from './time.js';
import sw from './sw.txt';
export { Bell } from './bell.js';

const HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const reply = (body, type, status = 200) => new Response(body, { status, headers: { ...HEADERS, 'Content-Type': type } });
const json = (data, status) => reply(JSON.stringify(data), 'application/json', status);

async function same(a, b) {
  if (!a || !b) return false;
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

// Only the real notification services of Apple, Google, Mozilla and Microsoft.
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

function readPhone(d) {
  try {
    const url = new URL(d.endpoint);
    const p256dh = d.keys.p256dh, auth = d.keys.auth;
    if (url.protocol !== 'https:' || url.port || !PUSH_HOSTS.test(url.hostname) || d.endpoint.length > 1000) return null;
    if (unb64(p256dh).length !== 65 || unb64(auth).length !== 16) return null;
    return { endpoint: d.endpoint, p256dh, auth };
  } catch { return null; }
}

// Peter's pages live under /me/<OWNER_KEY>/ and his friends' under /p/<FRIEND_KEY>/.
// The key in the address decides what the visitor may do.
async function handle(request, env) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/(me|p)\/([\w-]{20,})(\/.*)?$/);
  const owner = m?.[1] === 'me';
  if (!m || !(await same(m[2], owner ? env.OWNER_KEY : env.FRIEND_KEY)))
    return reply('This bell only opens with its private link.', 'text/plain', 404);
  const path = m[3];
  if (!path) return Response.redirect(url.origin + url.pathname + '/', 302);
  const is = (method, p) => request.method === method && path === p;

  if (is('GET', '/')) return reply(page.replaceAll('__ROLE__', owner ? 'owner' : 'friend'), 'text/html; charset=utf-8');
  if (is('GET', '/sw.js')) return reply(sw, 'text/javascript');
  if (is('GET', '/app.webmanifest')) {
    const home = `/${m[1]}/${m[2]}/`;
    return reply(JSON.stringify({
      name: 'Time to pray', short_name: 'Time to pray', id: home, start_url: home, scope: home,
      display: 'standalone', background_color: '#f8b928', theme_color: '#f8b928',
      icons: [192, 512].map((s) => ({ src: `/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any maskable' })),
    }), 'application/manifest+json');
  }

  const bell = env.BELL.get(env.BELL.idFromName('bell'));
  if (is('GET', '/api/state')) {
    const s = await bell.state(owner);
    s.vapid = env.VAPID_PUBLIC;
    if (owner) s.friendLink = `${url.origin}/p/${env.FRIEND_KEY}/`;
    return json(s);
  }
  if (is('POST', '/api/ring')) {
    const r = await bell.ring(owner ? 'test' : 'friend');
    return json(r, r.ok ? 200 : r.why === 'wait' || r.why === 'limit' ? 429 : 503);
  }

  if (!path.startsWith('/api/')) return reply('Not found', 'text/plain', 404);
  const body = await request.json().catch(() => null);

  // Peter's phone hears the bell. A friend's phone hears that Peter prayed.
  const role = owner ? 'owner' : 'friend';
  if (is('PUT', '/api/phone')) {
    const phone = readPhone(body);
    if (!phone) return json({ error: 'Bad phone' }, 400);
    await bell.addPhone(role, phone, url.origin);
    return json({ ok: true });
  }
  if (is('DELETE', '/api/phone')) {
    await bell.removePhone(role, String(body?.endpoint));
    return json({ ok: true });
  }

  // Everything below changes Peter's own things.
  if (!owner) return json({ error: 'Only Peter can do this.' }, 403);
  if (is('POST', '/api/amen')) {
    if (typeof body?.id !== 'string') return json({ error: 'Bad request' }, 400);
    return (await bell.amen(body.id)) ? json({ ok: true }) : json({ error: 'No such bell' }, 404);
  }
  if (is('PUT', '/api/day')) {
    const n = body?.n;
    if (!Number.isInteger(n) || n < 1 || n > 30 || typeof body.done !== 'boolean') return json({ error: 'Bad day' }, 400);
    await bell.setDay(n, body.done);
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  fetch: handle,
  async scheduled(controller, env) {
    const start = controller.scheduledTime - WAIT_MS;
    const prayer = prayerAt(start);
    if (!prayer) return;
    const result = await env.BELL.get(env.BELL.idFromName('bell')).scheduled(prayer, start);
    console.log(`day ${prayer.day}, ${prayer.hour}:00: ${result}`);
  },
};
