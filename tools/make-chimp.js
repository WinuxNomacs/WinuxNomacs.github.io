// Makes docs/assets/img/chimp-sprite.webp, the floating astronaut chimp for the Earth up close, from the animated
// GIF (640x360, 30 frames at 10 per second) kept out of the repo. The GIF has a grey checkerboard painted in as its
// background rather than real transparency, so this cuts it out in a headless browser's canvas (no image library
// needed): from the image's border, it flood-fills the low-saturation mid-greys of the checkerboard, which stop at
// the chimp's black outline; it drops stray specks the fill didn't reach, softens the edge by one pixel, crops all
// frames to the box they share and lays them out in rows of COLS. With Playwright installed:
//   node tools/make-chimp.js <the GIF> docs/assets/img/chimp-sprite.webp [preview.png]
// It prints the frame size and count, which main.js's CHIMP_FRAME, CHIMP_FRAMES and CHIMP_COLS must match. The
// preview shows a few frames over a bright background, to check the edges.
const { chromium } = require(process.env.PW || 'playwright');
const fs = require('fs');
const [src, dst, preview] = process.argv.slice(2);
const COLS = 6;
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ viewport: { width: 1200, height: 700 } });
    // ImageDecoder needs a secure page.
    await p.route('https://local.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' }));
    await p.goto('https://local.test/');
    const r = await p.evaluate(async ([data, COLS, wantPreview]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const dec = new ImageDecoder({ data: bytes, type: 'image/gif' });
      await dec.tracks.ready;
      const n = dec.tracks.selectedTrack.frameCount;
      const frames = [];
      let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, W, H;
      for (let k = 0; k < n; k++) {
        const { image } = await dec.decode({ frameIndex: k });
        W = image.displayWidth; H = image.displayHeight;
        const c = new OffscreenCanvas(W, H), g = c.getContext('2d');
        g.drawImage(image, 0, 0);
        const img = g.getImageData(0, 0, W, H), d = img.data;
        // The checkerboard: grey (channels within 24 of each other), between the outline's black and the suit's white.
        const isBack = (i) => {
          const r = d[i * 4], gg = d[i * 4 + 1], bb = d[i * 4 + 2];
          const lum = (r + gg + bb) / 3, sat = Math.max(r, gg, bb) - Math.min(r, gg, bb);
          return sat < 24 && lum > 60 && lum < 160;
        };
        const back = new Uint8Array(W * H), stack = [];
        for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x);
        for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
        while (stack.length) {
          const i = stack.pop();
          if (back[i] || !isBack(i)) continue;
          back[i] = 1;
          const x = i % W;
          if (x > 0) stack.push(i - 1);
          if (x < W - 1) stack.push(i + 1);
          if (i >= W) stack.push(i - W);
          if (i < W * (H - 1)) stack.push(i + W);
        }
        // Checkerboard trapped inside the outline (between the legs): an enclosed patch of greys that has both the
        // checkerboard's two greys (about 77 and 134) making up most of it, unlike the suit's graded shading.
        const seen = new Uint8Array(W * H);
        for (let s = 0; s < W * H; s++) {
          if (back[s] || seen[s] || !isBack(s)) continue;
          const patch = [s], st = [s];
          let dark = 0, light = 0;
          seen[s] = 1;
          while (st.length) {
            const i = st.pop(), lum = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
            if (Math.abs(lum - 77) < 10) dark++; else if (Math.abs(lum - 134) < 10) light++;
            const x = i % W;
            for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
              if (j >= 0 && j < W * H && !back[j] && !seen[j] && isBack(j)) { seen[j] = 1; st.push(j); patch.push(j); }
            }
          }
          const n = patch.length;
          if (n > 60 && dark > n * 0.2 && light > n * 0.2 && dark + light > n * 0.75) for (const i of patch) back[i] = 1;
        }
        // Crumbs of dark noise on the edge: a dark pixel with most of its neighbours cut away goes too (twice over).
        for (let pass = 0; pass < 2; pass++) {
          const drop = [];
          for (let i = 0; i < W * H; i++) {
            if (back[i] || (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3 > 70) continue;
            const x = i % W, y = (i - x) / W;
            let open = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx, yy = y + dy;
              if ((dx || dy) && (xx < 0 || yy < 0 || xx >= W || yy >= H || back[yy * W + xx])) open++;
            }
            if (open >= 5) drop.push(i);
          }
          for (const i of drop) back[i] = 1;
        }
        // Keep only the big pieces of what is left (the chimp), not specks of checkerboard noise.
        const comp = new Int32Array(W * H).fill(-1), sizes = [];
        for (let s = 0; s < W * H; s++) {
          if (back[s] || comp[s] >= 0) continue;
          const id = sizes.length, st = [s];
          let size = 0;
          comp[s] = id;
          while (st.length) {
            const i = st.pop(); size++;
            const x = i % W;
            for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
              if (j >= 0 && j < W * H && !back[j] && comp[j] < 0) { comp[j] = id; st.push(j); }
            }
          }
          sizes.push(size);
        }
        const biggest = Math.max(...sizes);
        const alpha = new Float32Array(W * H);
        for (let i = 0; i < W * H; i++) alpha[i] = !back[i] && sizes[comp[i]] > biggest * 0.01 ? 1 : 0;
        // Soften the edge: an edge pixel's alpha is the share of its 3x3 neighbourhood that is chimp.
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x;
          let sum = 0, cnt = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
            sum += alpha[yy * W + xx]; cnt++;
          }
          const a = alpha[i] ? sum / cnt : 0;
          d[i * 4 + 3] = Math.round(a * 255);
          if (a > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        }
        g.putImageData(img, 0, 0);
        frames.push(c);
      }
      const fw = x1 - x0 + 1, fh = y1 - y0 + 1, rows = Math.ceil(n / COLS);
      const sheet = new OffscreenCanvas(fw * COLS, fh * rows), sg = sheet.getContext('2d');
      frames.forEach((c, k) => sg.drawImage(c, x0, y0, fw, fh, (k % COLS) * fw, Math.floor(k / COLS) * fh, fw, fh));
      const url = (blob) => new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(blob); });
      const webp = await url(await sheet.convertToBlob({ type: 'image/webp', quality: 0.85 }));
      if (wantPreview) {
        for (const [k, bg] of [[0, '#3af'], [10, '#fd4'], [20, '#f0f'], [0, '#fff']]) {
          const c = document.createElement('canvas'); c.width = fw; c.height = fh;
          c.style.cssText = `background:${bg};margin:4px;width:${fw}px`;
          c.getContext('2d').drawImage(frames[k], x0, y0, fw, fh, 0, 0, fw, fh);
          document.body.appendChild(c);
        }
      }
      return { n, W, H, crop: [x0, y0, fw, fh], webp };
    }, [fs.readFileSync(src).toString('base64'), COLS, Boolean(preview)]);
    const buf = Buffer.from(r.webp.split(',')[1], 'base64');
    fs.writeFileSync(dst, buf);
    if (preview) await p.screenshot({ path: preview, fullPage: true });
    console.log(`${r.n} frames from ${r.W}x${r.H}, cropped at ${r.crop[0]},${r.crop[1]} to ${r.crop[2]}x${r.crop[3]}, ` +
                `${COLS} a row; ${buf.length} bytes`);
  } finally {
    await b.close();
  }
})();
