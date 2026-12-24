/** Orion 2.3's sliding highlight (`.s4-win` and its nested s4-w1…3) is a stack of clipping squares: what people see is where they overlap.
 *  The real box of the highlight matching `sel`, measured from the page (never from the variables that place it), or null. */
export const highlightBox = (p, sel) => p.evaluate(s => {
  const e = document.querySelector(s); if (!e) return null;
  const win = e.matches('.s4-win') ? e : [...e.querySelectorAll('.s4-win')].pop();
  const r = [win, ...win.querySelectorAll('s4-w1, s4-w2, s4-w3')].map(x => x.getBoundingClientRect());
  const x = Math.max(...r.map(q => q.left)), y = Math.max(...r.map(q => q.top));
  return { x, y, w: Math.min(...r.map(q => q.right)) - x, h: Math.min(...r.map(q => q.bottom)) - y };
}, sel);
