// Draws the Home Screen icons from the page's own bell. Run: node scripts/make-icons.cjs
const { chromium } = require('playwright');
const svg = `<svg viewBox="-60 -60 420 420" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100vw;height:100vh;background:#f8b928">
<path d="M150 20a20 20 0 0 1 20 20v14h-40V40a20 20 0 0 1 20-20z" fill="#35102f"/><circle cx="150" cy="252" r="25" fill="#e8452c"/>
<path d="M150 46c-52 0-80 38-84 88-3 42-10 66-34 86-6 6-3 18 7 18h222c10 0 13-12 7-18-24-20-31-44-34-86-4-50-32-88-84-88z" fill="#4a1741"/>
<path d="M150 46c52 0 80 38 84 88 3 42 10 66 34 86 6 6 3 18-7 18h-70c20-40 18-150-41-192z" fill="#35102f"/>
<path d="M112 72c-20 16-27 40-29 70" fill="none" stroke="#7a3069" stroke-width="10" stroke-linecap="round"/></svg>`;
(async () => {
  const b = await chromium.launch();
  for (const s of [180, 192, 512]) {
    const p = await b.newPage({ viewport: { width: s, height: s } });
    await p.setContent(`<body style="margin:0">${svg}`);
    await p.screenshot({ path: `${__dirname}/../public/icon-${s}.png` });
  }
  await b.close();
})();
