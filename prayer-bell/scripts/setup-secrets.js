// Makes the private keys and stores them in Cloudflare. Run once, after the first deploy.
// Running it again changes both links and disconnects the phone, so it asks for --replace.
import { execFileSync } from 'node:child_process';
import { randomBytes, webcrypto } from 'node:crypto';

const origin = process.argv[2];
if (!/^https:\/\/[^/]+$/.test(origin || '')) {
  console.error('Usage: node scripts/setup-secrets.js https://prayer-bell.<your-name>.workers.dev');
  process.exit(1);
}
const wrangler = (args, input) => execFileSync('npx', ['wrangler', ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
if (/OWNER_KEY/.test(wrangler(['secret', 'list'])) && !process.argv.includes('--replace')) {
  console.error('The keys already exist. Add --replace only if you want new links.');
  process.exit(1);
}
const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const secrets = {
  OWNER_KEY: randomBytes(24).toString('base64url'),
  FRIEND_KEY: randomBytes(18).toString('base64url'),
  VAPID_PUBLIC: Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
  VAPID_PRIVATE: (await webcrypto.subtle.exportKey('jwk', pair.privateKey)).d,
};
wrangler(['secret', 'bulk'], JSON.stringify(secrets));
console.log(`\nPeter only (do not share): ${origin}/me/${secrets.OWNER_KEY}/\nFor friends:               ${origin}/p/${secrets.FRIEND_KEY}/`);
