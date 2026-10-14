/** Save a generated file. Inside the Claude artifact viewer plain download links are blocked, so use its `downloads` capability there;
 *  everywhere else (local build, normal browser) use a download link. Resolves false when the viewer declines the save. */
type Downloads = { save(r: { filename: string; data: Blob }): Promise<unknown> };
type ClaudeHost = { use?: (name: string) => Promise<unknown> };

export async function saveFile(name: string, blob: Blob): Promise<boolean> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (host?.use) {
    let d: Downloads | null = null;
    try { d = (await host.use('downloads')) as Downloads | null; } catch { d = null; }
    if (d) {
      try { await d.save({ filename: name, data: blob }); return true; }
      catch (e) { if ((e as { code?: string })?.code === 'declined') return false; throw e; }
    }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
