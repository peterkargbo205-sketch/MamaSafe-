# Time to pray

A prayer bell for a 30-day fast, January 1 to 30, 2027. It runs on Cloudflare Workers (free plan).
It is separate from the MamaSafe app in the rest of this repository.

- Friends open a private link and press the bell. Peter's phone shows "Time to pray".
- If no friend rings within 10 minutes of 6 AM, 12 PM or 3 PM New Jersey time, the same notification is sent automatically.
- "Amen, I prayed" shows on the friend's page, and sends "Peter prayed" to friends who turned on notifications.
- Peter's own link is the only one that can check off days.

The two links hold the keys. **Never commit them.** They are stored as Cloudflare secrets, with the push keys.

| To | Do |
| --- | --- |
| Test | `npm install && npm test` |
| Publish | `npx wrangler deploy` |
| Make the keys and links (once) | `node scripts/setup-secrets.js https://prayer-bell.<name>.workers.dev` |
| Replace a leaked link | same, with `--replace`, then add the new page to the Home Screen |
| Change the press limit | `COOLDOWN_MINUTES` and `MAX_RINGS_PER_DAY` in `wrangler.jsonc`, then publish |
