// #165 – flagging a row that has a suggested SAP match as a JE / Payment asks "Already in SAP?" first.
// Checks that flag such rows on purpose call this on their page (before it loads the app): the question is answered
// "Flag Anyway" the moment it appears, so the check's own timing is unchanged.
export function autoFlagAnyway(page) {
  void page.addInitScript(() => {
    const answer = () => { const d = document.querySelector('[role=dialog][aria-label="Already in SAP?"]'); const b = d && [...d.querySelectorAll('button')].find(x => x.textContent?.trim() === 'Flag Anyway'); if (b) b.click(); };
    new MutationObserver(answer).observe(document, { childList: true, subtree: true });
    setInterval(answer, 150); // a dialog rendered between observer callbacks is still answered
  });
  return page;
}
