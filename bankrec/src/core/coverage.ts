import type { Store } from './types';
import { addDays } from './util';

/** How far one company's data goes, and what to export next. */
export interface Coverage { code: string; name: string; bank?: string; sap?: string; /** entered in SAP by hand here, not in an SAP import yet */ waiting: number; needBank: boolean; needSap: boolean }

/** the last weekday before a day: the newest day a bank export can be complete for */
export function lastWeekday(today: string): string { let d = addDays(today, -1); while ([0, 6].includes(new Date(d + 'T12:00:00Z').getUTCDay())) d = addDays(d, -1); return d; }

export function coverageOf(s: Store, code: string, today: string): Coverage {
  const ent = s.entities.find(e => e.code === code)!, max = (l: (string | undefined)[]) => l.reduce<string>((a, x) => (x && x > a ? x : a), '') || undefined;
  const mine = s.bank.filter(b => b.entity === code), docs = s.sap.filter(x => x.entity === code);
  // an export covers up to its own last day, even when nothing happened on it
  const bank = max(mine.flatMap(b => [b.date, b.asOf && b.asOf <= today ? b.asOf : undefined])), sap = max(docs.map(x => x.date));
  const waiting = mine.filter(b => b.jeDoc && !b.sapIds.length).length;
  const newer = mine.some(b => !b.sapIds.length && !b.ignore && !b.netZero && (!sap || b.date > sap));
  return { code, name: ent.name, bank, sap, waiting, needBank: !bank || bank < lastWeekday(today), needSap: mine.length > 0 && (waiting > 0 || newer) };
}
