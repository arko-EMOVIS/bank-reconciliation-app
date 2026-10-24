/** Save a generated file. Inside the Claude artifact viewer plain download links are blocked, so use its `downloads` capability there;
 *  everywhere else (local build, normal browser) use a download link. Resolves false when the viewer declines the save. */
type Downloads = { save(r: { filename: string; data: Blob }): Promise<unknown> };
type ClaudeHost = { use?: (name: string) => Promise<unknown> };
type Picker = (o: unknown) => Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>;

/** The viewer's save: 'saved', 'cancelled' (declined) or undefined when there is no viewer. */
async function viaHost(name: string, blob: Blob): Promise<'saved' | 'cancelled' | undefined> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (!host?.use) return undefined;
  let d: Downloads | null = null;
  try { d = (await host.use('downloads')) as Downloads | null; } catch { d = null; }
  if (!d) return undefined;
  try { await d.save({ filename: name, data: blob }); return 'saved'; }
  catch (e) { if ((e as { code?: string })?.code === 'declined') return 'cancelled'; throw e; }
}
function plainDownload(name: string, blob: Blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function saveFile(name: string, blob: Blob): Promise<boolean> {
  const r = await viaHost(name, blob);
  if (r) return r === 'saved';
  plainDownload(name, blob);
  return true;
}

/** #173 – a save that knows whether it happened: 'saved' (the viewer or the save-file picker finished writing), 'cancelled'
 *  (the user closed the picker or the viewer declined) or 'download' (a plain download started; browsers can't say whether it
 *  was saved, so the caller asks the user). */
export async function saveFileChecked(name: string, blob: Blob): Promise<'saved' | 'cancelled' | 'download'> {
  const r = await viaHost(name, blob);
  if (r) return r;
  const pick = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (pick) {
    try {
      const ext = name.includes('.') ? '.' + name.split('.').pop() : '.json';
      const h = await pick.call(window, { suggestedName: name, types: [{ description: 'Bank Reconciliation file', accept: { [blob.type || 'application/octet-stream']: [ext] } }] });
      const w = await h.createWritable(); await w.write(blob); await w.close();
      return 'saved';
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return 'cancelled';
      /* the picker isn't allowed here (policy, no click): fall back to a download */
    }
  }
  plainDownload(name, blob);
  return 'download';
}
