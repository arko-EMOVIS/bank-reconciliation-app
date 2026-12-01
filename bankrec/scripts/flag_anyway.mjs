// #165 – flagging a row that has a suggested SAP match as a JE / Payment asks "Already in SAP?" first.
// Checks that flag such rows on purpose call this on their page (before it loads the app): the question is answered
// "Flag Anyway" the moment it appears, so the check's own timing is unchanged.
// Await it before the first page.goto: the script must be registered before the app loads, or on a slow machine (CI) it misses the page
// and the dialog is never answered (sweep failed this way on 2026-12-01).
export async function autoFlagAnyway(page) {
  await page.addInitScript(() => {
    const answer = () => { const d = document.querySelector('[role=dialog][aria-label="Already in SAP?"]'); const b = d && [...d.querySelectorAll('button')].find(x => x.textContent?.trim() === 'Flag Anyway'); if (b) b.click(); };
    new MutationObserver(answer).observe(document, { childList: true, subtree: true });
    setInterval(answer, 150); // a dialog rendered between observer callbacks is still answered
  });
  return page;
}
