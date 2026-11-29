// Makes docs/assets/img/chimp-sprite.webp, the floating astronaut chimp for the Earth up close, from the animated
// GIF (640x360, 30 frames at 10 per second) kept out of the repo. The GIF has a grey checkerboard painted in as its
// background rather than real transparency, so this cuts it out in a headless browser's canvas (no image library
// needed). The chimp's grey fur is the same grey as the checkerboard's light squares, and the line round his face
// is faint where he turns his head, so colour alone can't tell them apart: instead it rebuilds the checkerboard as
// it would be with no chimp. Its squares repeat across the image in columns and rows of their own (the rows are
// uneven, with a lighter band), so it measures, in the empty strip at the left (x < LEFT), each row's two greys
// and pattern, and along the bottom rows each column's pattern; each pixel's expected grey is where the two
// patterns cross. In the few rows where that doesn't hold across the image (checked against the empty strip at
// the right, x >= W - RIGHT: part of the lighter band is shifted), any mid-grey counts, as the squares do not
// follow the pattern there; those rows cross the chimp's shoulders, not his face.
// From the image's border it then flood-fills the pixels that match that expected grey, as well as
// enclosed patches (between the legs) that match it over both kinds of square or over dark squares alone, drops stray specks, blurs the
// edge (alpha fades in over FEATHER px inside the outline), crops all frames to the box they share and lays them out in rows of COLS. With Playwright:
//   node tools/make-chimp.js <the GIF> docs/assets/img/chimp-sprite.webp [preview.png]
// It prints the frame size and count, which main.js's CHIMP_FRAME, CHIMP_FRAMES and CHIMP_COLS must match. The
// preview shows a few frames over a bright background, to check the edges.
const { chromium } = require(process.env.PW || 'playwright');
const fs = require('fs');
const [src, dst, preview] = process.argv.slice(2);
const COLS = 6;
const LEFT = 150; // the strip at the left that the chimp never reaches, in px
const RIGHT = 130; // and at the right
const FEATHER = Number(process.env.FEATHER || 4); // how far in from the outline the edge fades, in px
const TOL = 20;   // how far (in grey levels) a pixel may be from the expected checkerboard and still be background
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ viewport: { width: 1200, height: 700 } });
    // ImageDecoder needs a secure page.
    await p.route('https://local.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' }));
    await p.goto('https://local.test/');
    const r = await p.evaluate(async ([data, COLS, LEFT, RIGHT, TOL, FEATHER, wantPreview]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const dec = new ImageDecoder({ data: bytes, type: 'image/gif' });
      await dec.tracks.ready;
      const n = dec.tracks.selectedTrack.frameCount;
      const frames = [];
      let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, W, H, looseRows = 0;
      for (let k = 0; k < n; k++) {
        const { image } = await dec.decode({ frameIndex: k });
        W = image.displayWidth; H = image.displayHeight;
        const c = new OffscreenCanvas(W, H), g = c.getContext('2d');
        g.drawImage(image, 0, 0);
        const img = g.getImageData(0, 0, W, H), d = img.data;
        // The checkerboard as it would be with no chimp. Each row's dark and light greys (Ld, Ll), from the strip.
        const lum = new Float32Array(W * H);
        for (let i = 0; i < W * H; i++) lum[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
        const Ld = new Float32Array(H), Ll = new Float32Array(H);
        for (let y = 0; y < H; y++) {
          const v = Array.from(lum.subarray(y * W, y * W + LEFT)).sort((a, b) => a - b);
          Ld[y] = v[Math.floor(LEFT * 0.25)]; Ll[y] = v[Math.floor(LEFT * 0.75)];
        }
        const light = (x, y) => Math.min(1, Math.max(0, (lum[y * W + x] - Ld[y]) / Math.max(1, Ll[y] - Ld[y]))); // 0..1
        // Each row's pattern, from the strip's column that is furthest from the squares' edges; each column's, from
        // whichever bottom row is furthest from them, flipped where that row starts light.
        let xr = 0, bestX = -1;
        for (let x = 0; x < LEFT; x++) {
          let s = 0;
          for (let y = 0; y < H; y++) s += Math.abs(light(x, y) - 0.5);
          if (s > bestX) { bestX = s; xr = x; }
        }
        const rowP = Float32Array.from({ length: H }, (_, y) => light(xr, y));
        let yc = H - 1;
        for (let y = H - 3; y < H; y++) if (Math.abs(rowP[y] - 0.5) > Math.abs(rowP[yc] - 0.5)) yc = y;
        const colP = Float32Array.from({ length: W }, (_, x) => (rowP[yc] > 0.5 ? 1 - light(x, yc) : light(x, yc)));
        // Expected lightness where they cross (a soft "either but not both"), and expected grey.
        const expect = new Float32Array(W * H), E = new Float32Array(W * H);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const a = colP[x], b = rowP[y], e = a + b - 2 * a * b, i = y * W + x;
          expect[i] = e; E[i] = Ld[y] + (Ll[y] - Ld[y]) * e;
        }
        // Rows where the pattern fails in the right strip (and the two rows either side) take any mid-grey.
        const loose = new Uint8Array(H);
        for (let y = 0; y < H; y++) {
          let s = 0;
          for (let x = W - RIGHT; x < W; x++) s += Math.abs(lum[y * W + x] - E[y * W + x]);
          if (s / RIGHT > TOL / 2) for (let yy = Math.max(0, y - 2); yy <= Math.min(H - 1, y + 2); yy++) loose[yy] = 1;
        }
        looseRows = Math.max(looseRows, loose.reduce((a, b) => a + b, 0));
        // strict: only where the pattern holds (for the enclosed patches, which the suit's greys must not pass).
        const isBack = (i, strict) => {
          const sat = Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
          if (sat >= 28) return false;
          if (loose[Math.floor(i / W)]) return !strict && lum[i] > 60 && lum[i] < 160;
          return Math.abs(lum[i] - E[i]) < TOL;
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
        // Checkerboard trapped inside the outline (between the legs): an enclosed patch matching it over both dark
        // and light squares, or over dark squares alone (a single dark square showing through a gap between the
        // boots, under an arm, by the propeller's stem). Fur matches only over light squares, so its patches have
        // too little dark part for either.
        const seen = new Uint8Array(W * H);
        for (let s = 0; s < W * H; s++) {
          if (back[s] || seen[s] || !isBack(s, true)) continue;
          const patch = [s], st = [s];
          let dark = 0, lit = 0;
          seen[s] = 1;
          while (st.length) {
            const i = st.pop();
            if (expect[i] < 0.3) dark++; else if (expect[i] > 0.7) lit++;
            const x = i % W;
            for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
              if (j >= 0 && j < W * H && !back[j] && !seen[j] && isBack(j, true)) { seen[j] = 1; st.push(j); patch.push(j); }
            }
          }
          const n = patch.length;
          if ((n > 60 && dark > n * 0.2 && lit > n * 0.2) || (n > 30 && dark > n * 0.8)) for (const i of patch) back[i] = 1;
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
        // Blur the edge: alpha fades in over the FEATHER pixels nearest the background (a 3-4 chamfer distance,
        // so the fade is round), which hides the checkerboard specks and the ragged GIF fringe along the outline.
        const dist = new Float32Array(W * H);
        for (let i = 0; i < W * H; i++) dist[i] = alpha[i] ? 1e9 : 0;
        const relax = (i, x, y, dx, dy, w) => {
          const xx = x + dx, yy = y + dy;
          const o = xx < 0 || yy < 0 || xx >= W || yy >= H ? 0 : dist[yy * W + xx];
          if (o + w < dist[i]) dist[i] = o + w;
        };
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (!dist[i]) continue;
          relax(i, x, y, -1, 0, 3); relax(i, x, y, 0, -1, 3); relax(i, x, y, -1, -1, 4); relax(i, x, y, 1, -1, 4);
        }
        for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
          const i = y * W + x;
          if (!dist[i]) continue;
          relax(i, x, y, 1, 0, 3); relax(i, x, y, 0, 1, 3); relax(i, x, y, 1, 1, 4); relax(i, x, y, -1, 1, 4);
        }
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const t = Math.min(1, (dist[i] / 3 - 0.5) / FEATHER);
          const a = t > 0 ? t * t * (3 - 2 * t) : 0;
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
      return { n, W, H, crop: [x0, y0, fw, fh], looseRows, webp };
    }, [fs.readFileSync(src).toString('base64'), COLS, LEFT, RIGHT, TOL, FEATHER, Boolean(preview)]);
    const buf = Buffer.from(r.webp.split(',')[1], 'base64');
    fs.writeFileSync(dst, buf);
    if (preview) await p.screenshot({ path: preview, fullPage: true });
    console.log(`${r.n} frames from ${r.W}x${r.H}, cropped at ${r.crop[0]},${r.crop[1]} to ${r.crop[2]}x${r.crop[3]}, ` +
                `${COLS} a row; at most ${r.looseRows} rows off the pattern; ${buf.length} bytes`);
  } finally {
    await b.close();
  }
})();
