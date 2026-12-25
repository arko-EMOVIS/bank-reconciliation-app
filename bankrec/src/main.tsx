import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { Layer } from './ui';
import { store } from './store';
import { startDesktop } from './desktop';
import { askHandOver, onHandOverRequest, takeLock } from './single';
import './orion/orion.core.min.css'; // Orion 2.2.1 (vendored, see src/orion/README.md): layered, so styles.css wins
import './orion/orion.data.min.css'; // Orion's data pack: the data table (.s4-table), its sort buttons, figures and hero amounts (.s4-amount)
import './orion/orion.copy.min.css'; // Orion's copy pack (decision 0099): copy boxes (.s4-copy) and tables that copy (data-copy-cells)
import './orion/brand.css'; // the Emovis accent as Orion color roles (light + dark)
import './styles.css';
import './v12.css';

/* Orion round 0061 / 0065: a box that takes focus only to hold the place (tabindex -1: a dialog box, main) is ringed only after a key.
   Orion's core.js sets data-s4-input from the last key or tap; orion.js isn't loaded (React owns the DOM), so the app sets it here. */
const html = document.documentElement;
addEventListener('keydown', e => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) html.setAttribute('data-s4-input', 'key'); }, true);
addEventListener('pointerdown', () => html.setAttribute('data-s4-input', 'pointer'), true);
/* Orion issues 62 / 64 (core.js): data-s4-focus says how the last focus arrived – "pointer" for a tap or click, "key" otherwise. Orion's
   text field reads it: a click shows the quiet hairline inside the box, the keyboard the focus ring round it. Without it every clicked
   field drew the keyboard ring (v9.31). */
let lastInput: 'pointer' | 'key' = 'key';
addEventListener('pointerdown', () => { lastInput = 'pointer'; }, true);
addEventListener('keydown', e => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) lastInput = 'key'; }, true);
addEventListener('focusin', () => html.setAttribute('data-s4-focus', lastInput), true);
/* Orion's text-field.js: the whole field is the hit area. The control is only the box's middle column, so a click on the box's padding,
   its label row or beside a short value focused nothing (v9.31: "can't type in the SAP Document box"). A person's own click puts the
   cursor in the field they clicked (Orion 0049 allows it: it is their act); buttons, links and the field's own extras keep their click. */
addEventListener('click', e => {
  const t = e.target as HTMLElement | null; if (!t || !e.isTrusted) return;
  const f = t.closest<HTMLElement>('.s4-text-field'); if (!f) return;
  if (t.closest('button, a, label, [role=listbox], .s4-text-field-supporting, .field-end, .copycell')) return;
  const c = f.querySelector<HTMLElement>(':scope > :is(input, textarea, .s4-text-field-select)');
  if (!c || c === t || (c as HTMLInputElement).disabled || document.activeElement === c) return;
  if (c.matches('.s4-text-field-select')) c.click(); else c.focus();
}, true);   // capture: rows and the SAP Document box stop the click's bubbling (so a click in them doesn't select the row), which hid it from a bubbling listener

const root = createRoot(document.getElementById('root')!);
const start = () => { startDesktop(); onHandOverRequest(() => store.handOver()); root.render(<StrictMode><App /></StrictMode>); };

/** Shown instead of the app when another tab already has it open (#138). */
function OtherTab() {
  const [waiting, setWaiting] = useState(false);
  const [closed, setClosed] = useState(false);
  return (
    <Layer kind="dialog" alert labelledBy="other-t" describedBy="other-d" className="block-modal">
        <h2 className="s4-dialog-headline" id="other-t">Bank Reconciliation Is Already Open in Another Tab</h2>
        <div className="body s4-dialog-content">
          <p id="other-d">Only one tab can work on the data at a time, so nothing is overwritten. Use the other tab, or move here – the other tab saves what it has and stops.</p>
          {closed && <p className="faint">You can close this tab now.</p>}
        </div>
        <footer className="s4-dialog-actions">
          <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => { window.close(); setClosed(true); }}>Close</button>
          <button className="btn primary s4-button" data-variant="filled" data-autofocus disabled={waiting} onClick={() => { setWaiting(true); askHandOver(); void takeLock(true).then(start); }}>{waiting ? 'Moving…' : 'Use It Here'}</button>
        </footer>
      
    </Layer>
  );
}

void takeLock(false).then(got => (got ? start() : root.render(<StrictMode><OtherTab /></StrictMode>)));
