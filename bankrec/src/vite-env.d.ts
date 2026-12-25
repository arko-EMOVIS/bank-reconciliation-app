/// <reference types="vite/client" />

interface AppUpdate { status: 'off' | 'idle' | 'checking' | 'downloading' | 'ready' | 'current' | 'error'; auto: boolean; version?: string; percent?: number; at?: number; /** an update key is saved (never the key itself), and its last day */ key?: boolean; keyUntil?: string; /** GitHub wants a key, or no longer takes this one */ needKey?: boolean }
/** Set by the Windows app's preload script (desktop/preload.cjs); absent in the browser. */
interface BankRecDesktop {
  /** Where the data lives, e.g. C:\Users\Me\AppData\Roaming\BankRec */
  dataDir: string;
  backupDir: string;
  version: string;
  openDataFolder(): Promise<void>;
  /** Rolling safety-net copy: main keeps one file per day, the newest 30. */
  writeAutoBackup(json: string): Promise<{ ok: boolean; file?: string; error?: string }>;
  listAutoBackups(): Promise<{ name: string; size: number; time: number }[]>;
  /** Main asks the page to finish its last save before the window closes; the page answers with flushed(). */
  onFlushRequest(cb: () => void): void;
  flushed(): void;
  openBackupFolder(): Promise<void>;
  openReleases(): Promise<void>;
  /** The window's own strip and background follow the app's light or dark mode. */
  setDark(dark: boolean): void;
  updateState(): Promise<AppUpdate>;
  onUpdate(cb: (u: AppUpdate) => void): void;
  checkForUpdate(): Promise<void>;
  setAutoUpdate(on: boolean): Promise<void>;
  /** Tries a key and saves it; '' takes it out. */
  setUpdateKey(key: string): Promise<{ ok: boolean; error?: string }>;
  /** Saves, closes, installs and opens again. */
  installUpdate(): Promise<void>;
}
interface Window { bankrecDesktop?: BankRecDesktop }
