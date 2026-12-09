import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { Layer } from './ui';
import { store } from './store';
import { askHandOver, onHandOverRequest, takeLock } from './single';
import './orion/orion.core.min.css'; // Orion 1.2.0 (vendored, see src/orion/README.md): layered, so styles.css wins
import './orion/orion.data.min.css'; // Orion's data pack: the data table (.s4-table), its sort buttons and figures
import './orion/brand.css'; // the Emovis accent as Orion color roles (light + dark)
import './styles.css';

/* Orion round 0061 / 0065: a box that takes focus only to hold the place (tabindex -1: a dialog box, main) is ringed only after a key.
   Orion's core.js sets data-s4-input from the last key or tap; orion.js isn't loaded (React owns the DOM), so the app sets it here. */
const html = document.documentElement;
addEventListener('keydown', e => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) html.setAttribute('data-s4-input', 'key'); }, true);
addEventListener('pointerdown', () => html.setAttribute('data-s4-input', 'pointer'), true);

const root = createRoot(document.getElementById('root')!);
const start = () => { onHandOverRequest(() => store.handOver()); root.render(<StrictMode><App /></StrictMode>); };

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
