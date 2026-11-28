// Opens the site in headless Chromium, takes it as far through the tour as asked, and reports what it shows.
//
//   PW=<path to the playwright module> node .claude/skills/browser-check/check.js --out <folder> [options]
//
//   --stage landing|solar|globe   how far to go (default landing): the landing page, the solar system at the
//                                 Earth after the tour, or the Earth up close
//   --view desk|phone             1100x750 (default) or 390x844
//   --reduced                     emulate "reduce motion"
//   --pick "Mars,Sun,James Webb"  at the solar stage, pick each body by its name button ("all" for every one)
//   --click "<selector>"          at the stage, click this (e.g. '[data-layer="astronaut"]'); repeatable
//   --eval "<expression>"         evaluate in the page at the end and print the result
//   --wait <seconds>              extra time before the final screenshot (default 0)
//   --frames <n>                  take n screenshots, --wait seconds apart (default 1)
//   --port <n>                    port for the check's own server (default 8766)
//
// It serves docs/ itself (python3 -m http.server on --port) and stops that server when done. Requests to
// github.com are answered locally, so the title coin's redirect never leaves the machine. It prints one line per
// step and exits 1 if the page logged any error or a step timed out. Screenshots go in --out.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const out = opt('out');
const stage = opt('stage', 'landing'), view = opt('view', 'desk'), port = Number(opt('port', 8766));
const reduced = args.includes('--reduced'), pick = opt('pick'), expr = opt('eval'), extra = Number(opt('wait', 0));
const clicks = args.flatMap((a, i) => (a === '--click' ? [args[i + 1]] : [])), frames = Number(opt('frames', 1));
if (!out || !['landing', 'solar', 'globe'].includes(stage) || !['desk', 'phone'].includes(view)) {
  console.error('usage: node check.js --out <folder> [--stage landing|solar|globe] [--view desk|phone] ' +
                '[--reduced] [--pick "Mars,Sun"|all] [--click "<selector>"] [--eval "<expr>"] [--wait <s>] ' +
                '[--frames <n>] [--port <n>]');
  process.exit(2);
}
const { chromium } = require(process.env.PW || 'playwright');
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(out, { recursive: true });
const tag = `${view}${reduced ? '-reduced' : ''}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Waits for the server to answer, at most 15 s.
async function serverUp(url) {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* not yet */ }
    await sleep(250);
  }
  throw new Error(`server on ${url} did not answer`);
}

(async () => {
  const errs = [];
  let failed = false, browser;
  // python3 itself, not a shell, so its PID is the server's own.
  const server = spawn('python3', ['-m', 'http.server', String(port), '-d', path.join(root, 'docs')],
                       { stdio: 'ignore' });
  try {
    const base = `http://localhost:${port}/`;
    await serverUp(base);
    browser = await chromium.launch();
    const ctx = await browser.newContext({
      viewport: view === 'phone' ? { width: 390, height: 844 } : { width: 1100, height: 750 },
      reducedMotion: reduced ? 'reduce' : 'no-preference',
    });
    await ctx.route('https://github.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>GitHub stub</title>' }));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const shot = async (name) => { const f = path.join(out, `${tag}-${name}.png`); await p.screenshot({ path: f }); console.log('screenshot', f); };
    const text = (sel) => p.evaluate((s) => document.querySelector(s)?.innerText.replace(/\n/g, ' | ') ?? null, sel);
    const status = () => p.evaluate(() => document.getElementById('tour-status').textContent);

    await p.goto(base, { timeout: 90000 });
    await sleep(3000);
    console.log('landing: quote', JSON.stringify(await text('#quote .sr-only')));
    if (stage === 'landing') await shot('landing');

    if (stage !== 'landing') {
      await p.locator('#head').click({ force: true }); // the head never stops drifting
      // Arrived when the zoom buttons show (the tour has reached the Earth and exploring works).
      await p.waitForSelector('#zoom.is-shown', { timeout: 120000 });
      await sleep(1500);
      console.log('solar: status', JSON.stringify(await status()));
      await shot('solar');
    }

    if (stage === 'solar' && pick) {
      const all = await p.evaluate(() => [...document.querySelectorAll('.planet-label')].map((l) => l.dataset.name));
      const names = pick === 'all' ? all : pick.split(',').map((s) => s.trim());
      for (const n of names) {
        if (!all.includes(n)) { console.log(`pick ${n}: no such name button (have: ${all.join(', ')})`); failed = true; continue; }
        await p.evaluate((n) => document.querySelector(`.planet-label[data-name="${n}"]`).click(), n);
        await sleep(700);
        // textContent, since a marker off screen (is-off) is hidden and has no innerText.
        const m = await p.evaluate(() => { const b = document.getElementById('body-marker'); return { shown: b.classList.contains('is-shown'), off: b.classList.contains('is-off'), text: [...b.querySelectorAll('.marker-label span, #body-name')].map((e) => e.textContent).join(' | ') }; });
        console.log(`pick ${n}: marker ${JSON.stringify(m.text)}${m.shown ? '' : ' (not shown)'}${m.off ? ' (off screen)' : ''}` +
                    `; status ${JSON.stringify(await status())}`);
        await shot(`pick-${n.replace(/\W+/g, '')}`);
      }
    }

    if (stage === 'globe') {
      await p.locator('#earth-dive').click({ force: true });
      await p.waitForSelector('#globe-caption.is-shown', { timeout: 60000 });
      await sleep(reduced ? 1500 : 4000); // let the images and the space junk arrive
      console.log('globe: caption', JSON.stringify(await text('#globe-caption')));
      console.log('globe: junk note', JSON.stringify(await text('#junk-note')));
      console.log('globe: status', JSON.stringify(await status()));
    }

    for (const sel of clicks) {
      await p.locator(sel).click({ force: true });
      console.log('clicked', sel);
      await sleep(500);
    }
    for (let i = 0; i < frames; i++) {
      if (extra) await sleep(extra * 1000);
      if (expr) console.log('eval', JSON.stringify(await p.evaluate(expr)));
      if (stage === 'globe' || extra || clicks.length) await shot(`${stage === 'globe' ? 'globe' : `${stage}-later`}${frames > 1 ? `-${i}` : ''}`);
    }
  } catch (e) {
    failed = true;
    console.log('FAILED:', e.message.split('\n')[0]);
  } finally {
    if (browser) await browser.close();
    server.kill();
    console.log('errors', JSON.stringify(errs));
    process.exitCode = failed || errs.length ? 1 : 0;
  }
})();
