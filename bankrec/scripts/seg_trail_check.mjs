import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts } from './paths.mjs';
// #78 – the segmented filter's sliding pill: while it moves, no pink is painted outside the pill's own box (light = dark).
// #77 – in light mode the pill used the primary fill; since v9.25 (Orion 0082) it is the neutral selection (--seg-on).
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts()); let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const pinkish = (r, g, bl) => r > 150 && r - g > 60 && r - bl > 20;
for (const sc of ['light', 'dark']) {
  const c = await b.newContext({ colorScheme: sc, viewport: { width: 1920, height: 1080 } });
  const p = await c.newPage();
  await p.goto(APP_URL);
  await p.getByRole('button', { name: 'Import Files' }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(700); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2200);
  await p.mouse.move(5, 1000);
  const cdp = await c.newCDPSession(p); await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
  const seg = p.locator('.mainseg[aria-label=Show]').first(); const box = await seg.boundingBox();
  const chips = seg.locator('.fchip');
  let worst = 0, frames = 0;
  for (const k of [1, 2, 0]) {
    await chips.nth(k).click(); await p.mouse.move(5, 1000);
    for (let f = 0; f < 12; f++) {
      const pos = () => seg.evaluate(el => { const cs = getComputedStyle(el, '::before'); const m = new DOMMatrix(cs.transform); return { x: m.e, w: parseFloat(cs.width) }; });
      // the pill keeps moving while the screenshot is taken: allow anywhere between its box before and after the shot
      const a = await pos(); const png = await seg.screenshot({ animations: 'allow' }); const z = await pos();
      const pill = { x: Math.min(a.x, z.x), w: Math.max(a.x + a.w, z.x + z.w) - Math.min(a.x, z.x) };
      const n = await p.evaluate(async ({ b64, pill, pad }) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const x = cv.getContext('2d'); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, img.width, img.height).data; const sx = img.width / pad.w; let n = 0;
        for (let yy = 0; yy < img.height; yy++) for (let xx = 0; xx < img.width; xx++) {
          const i = (yy * img.width + xx) * 4, X = xx / sx - pad.cl;
          if (X >= pill.x - 2 && X <= pill.x + pill.w + 2) continue; // 2px: anti-aliased edge + the button shadow
          const r = d[i], g = d[i + 1], bl = d[i + 2]; if (r > 150 && r - g > 60 && r - bl > 20) n++;
        }
        return n;
      }, { b64: png.toString('base64'), pill, pad: { w: box.width, cl: await seg.evaluate(el => el.clientLeft) } });
      if (n > worst) console.log('    frame', k, f, n, JSON.stringify(pill)); worst = Math.max(worst, n); frames++;
      if (f === 4) await seg.screenshot({ path: ensure(P_SCREENS + `seg-${sc}-${k}.png`), animations: 'allow' });
    }
  }
  ok(worst === 0, `${sc}: ${frames} frames while switching, pink pixels outside the pill: max ${worst}`);
  if (sc === 'light') {
    // v9.25 (Orion 0082): a connected group's selection is neutral, never the primary fill – the pill is the --seg-on token
    const [pill, ref] = await Promise.all([seg.evaluate(el => getComputedStyle(el, '::before').backgroundColor), seg.evaluate(el => { const d = document.createElement('i'); d.style.background = 'var(--seg-on)'; el.append(d); const v = getComputedStyle(d).backgroundColor; d.remove(); return v; })]);
    const btn = await p.locator('.btn.primary').first().evaluate(el => getComputedStyle(el).backgroundColor);
    ok(pill === ref && pill !== btn, `light: pill ${pill} = the neutral selection (--seg-on), not the primary button ${btn}`);
  }
  await c.close();
}
await b.close(); process.exit(fail ? 1 : 0);
