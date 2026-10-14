import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
for (const sc of ['dark', 'light']) {
  const p = await (await b.newContext({ colorScheme: sc, viewport: { width: 2560, height: 1440 } })).newPage();
  const D = '/home/claude/deliver/sample/', O = '/home/claude/deliver/screens/v8/';
  (await import('fs')).mkdirSync(O, { recursive: true });
  await p.goto('file:///home/claude/deliver/Bank-Reconciliation.html');
  await p.getByRole('button', { name: 'Import files' }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(700); await p.getByRole('button', { name: /Import 2 files/ }).click(); await p.waitForTimeout(2200);
  await p.locator('button.mainf', { hasText: /^All/ }).click();
  const r = p.locator('tr.r');
  await r.nth(4).locator('.qb', { hasText: 'JE' }).click(); await r.nth(6).locator('.qb', { hasText: 'Pay' }).click();
  await r.nth(8).click(); await p.locator('.who button', { hasText: 'Steve' }).first().click().catch(() => {});
  await p.locator('.nav button.item', { hasText: 'Tie-out' }).click(); await p.waitForTimeout(300);
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('Control+z'); await p.waitForTimeout(450);
  await p.screenshot({ path: O + `undo-jump-${sc}.png` });
  await p.waitForTimeout(1500);
  await p.locator('.undobar .hist').click(); await p.waitForTimeout(250);
  await p.screenshot({ path: O + `history-${sc}.png` });
}
await b.close();
