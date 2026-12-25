import type { RecWorkbook } from './importers';
export type BankKind = 'santander' | 'rbc' | 'bai';

export interface Entity {
  code: string;            // SAP company code
  name: string;
  currency: 'USD' | 'CAD';
  /** true: postings go to the outstanding GL (5119…) and are cleared to the bank GL (5129…) at month end.
   *  false (e.g. 1280): one bank GL, no clearing – the rec ties to the current SAP balance. */
  clears: boolean;
  outstandingGL: string;   // 5119xxxx – bank clearing (outstanding) account
  bankGL: string;          // 5129xxxx – cleared bank account (or the only bank GL when clears = false)
  /** tax jurisdiction code pasted on JE lines whose GL is 60000000–69999999; blank = none (the JE screen warns) */
  taxJurisdiction: string;
  /** #225 – show the Known Variances row on Month End for this company (default on for 1280 only) */
  knownVariances?: boolean;
  /** #252 – FX Loss / Gain Journal Entry defaults (Settings → Companies & GL Accounts). Blank GL = the FX Journal Entry isn't offered. */
  fxLossGL?: string;
  /** FX Gain GL when it differs from the loss account; blank = same account */
  fxGainGL?: string;
  fxAssignment?: string;
  /** optional – an FX Journal Entry is valid without a Cost Center or WBS Element */
  fxCostCenter?: string;
  fxWbs?: string;
  fxText?: string;
  /** #307 – GL lines (SAP export) dated before this day (ISO) are left out on import, e.g. a company with no clearing account (1280)
   *  whose GL export goes back years. Blank = import everything. */
  glImportStart?: string;
}
// Bank account numbers are deliberately NOT stored anywhere in the app's data.

export interface Coding {
  gl: string;              // offset GL (the "other side" of the JE)
  costCenter?: string;
  wbs?: string;
  text: string;
  assignment?: string;
  taxJurisdiction?: string;
  ruleId?: string;         // rule this was suggested from
  /** #291 – the rule was applied by hand (Apply a Rule…) to a transaction it doesn't match by itself: one time only, the rule is not changed */
  ruleByHand?: boolean;
  /** #252 – FX Loss / Gain entry for the difference between a payment's bank amount and its SAP amount: no tax jurisdiction, cost object optional, Assignment required */
  fx?: 'loss' | 'gain';
  /** #259 – a JE split over several offset lines (two or more), each with its own amount (positive cents) and coding. The top-level fields above always mirror
   *  line 1. Absent = one line (every JE made before v9.19). The lines must add up to the JE amount (the bank amount, or the difference). */
  lines?: CodingLine[];
  diffCents?: number;      // JE covers only the difference between the bank amount and the matched SAP Documents (signed like the bank amount)
}

/** One offset line of a split JE (#259). `cents` is positive. #282 – the side is relative to the bank line: by default the opposite side
 *  (a withdrawal's offset is a debit), `same: true` puts the line on the bank line's side. The lines net to the entry total: opposite − same. */
export interface CodingLine { gl: string; text: string; assignment?: string; costCenter?: string; wbs?: string; cents: number; same?: boolean }

export interface BankTxn {
  id: string;
  entity: string;
  date: string;            // ISO yyyy-mm-dd
  type: string;
  desc: string;
  cents: number;           // signed: negative = withdrawal
  balanceCents?: number;
  srcKey: string;          // dedupe key
  source: string;          // file it came from
  asOf?: string;           // last date covered by the export this row came from (newer exports win when the bank re-words a transaction)
  // --- user work ---
  sapIds: string[];        // confirmed SAP Documents
  matchedBy?: 'auto' | 'user';
  note: string;
  responsible: string;
  netZero?: boolean;       // offsetting pair – no SAP entry needed
  ignore?: boolean;
  coding?: Coding;         // JE coding for this transaction
  jeState?: 'draft' | 'exported' | 'posted';
  /** Recorded as a vendor payment (out) or customer payment (in) instead of a JE */
  payment?: Payment;
  /** sorted on Reconcile as needing a Journal Entry (details are filled in on the Journal Entries tab) */
  route?: 'je';
  /** SAP Document of the posted JE – matched automatically when that document shows up in a GL import */
  jeDoc?: string;
  reviewed?: boolean;
  /** Worked in a later month's rec (books closed early – e.g. 9/29–9/30 activity recorded in October). 'yyyy-mm' */
  carryTo?: string;
  /** imported with the same date and amount as this other Bank Transaction – the user keeps both or removes one */
  possibleDupOf?: string;
  /** #255 – the other side of a transfer between two of the companies (a Bank Transaction id), confirmed by the user; set on both sides */
  transferId?: string;
  /** #255 – Bank Transactions the user said are not the other side of this one */
  notTransfer?: string[];
  /** v12 – suggested matches the user said are wrong ("Not This Match"): each is the suggestion's key (see `sugKey`), never suggested again for this line */
  notMatch?: string[];
}

/** A Bank Transaction removed as a duplicate import – its key stays so the same export doesn't bring it back. */
export interface RemovedTxn { entity: string; srcKey: string; date: string; cents: number; desc: string; at: string }

/** #317 – a General Ledger line taken out of the app by hand. The whole line is kept, so it can be put back and the same export skips it. */
export interface RemovedSap { line: SapItem; at: string }

export interface Payment { /** direction, always taken from the bank amount sign: out = money left the bank */ kind: 'out' | 'in'; /** who it is with (a vendor can refund us; a customer can be refunded). Older data: out→vendor, in→customer */ party?: 'vendor' | 'customer'; /** the SAP text as typed on the Payments tab; blank = "Payment to/from NAME" */ text?: string; name: string; partyId: string; /** #249 – one bank transaction that pays several vendors at once (entered in SAP outside the app): no vendor name or ID; the SAP Document is optional */ batch?: boolean; /** #247 – the payment rule that filled in the name and ID (cleared when they are changed) */ ruleId?: string; /** optional note on a batch payment */ note?: string }

export interface SapItem {
  id: string;
  entity: string;
  doc: string;
  date: string;
  cents: number;
  text: string;
  header: string;
  assignment: string;
  gl: string;
  ref: string;
  user: string;
  cleared: boolean;        // cleared per the SAP export
  /** Cleared by a clearing JE entered from the Clearing tab */
  clearedInApp?: { at: string; doc?: string };
  /** reversed in SAP (#187): dropped out of SAP's open items and the user said it was reversed – kept for history, out of matching and balances */
  reversed?: { at: string };
  /** marked cleared by the user when it dropped out of SAP's open items (#187) – `cleared` is set too */
  clearedInSap?: { at: string };
}

export interface Rule {
  id: string;
  pattern: string;         // normalized description (upper-case). Also matched as "contains"
  /** Custom rules: bank description (or type) containing these words uses this coding. Empty = use `pattern`. */
  keywords?: string[];
  match?: 'any' | 'all';   // how `keywords` combine (default any)
  name?: string;           // optional label shown in the rules list
  entity?: string;         // restrict to an entity (blank = all)
  /** #281 – restricted to several companies (two or more); a single company stays in `entity`. Neither = all companies. */
  entities?: string[];
  sign?: 'debit' | 'credit';
  amountCents?: number;    // optional exact amount (useful when the bank description is blank)
  coding: Coding;
  note?: string;
  responsible?: string;
  uses: number;
  lastUsed?: string;
  source?: 'user';
}

/** #218 – a visible, editable rule for payments: a bank line that matches fills in the payee, the SAP text and the vendor / customer ID. */
export interface PayRule {
  id: string;
  /** bank description text the line must contain (upper-case, numbers count – #221) */
  pattern: string;
  keywords?: string[];
  match?: 'any' | 'all';
  name?: string;
  entity?: string;
  /** #281 – see Rule.entities */
  entities?: string[];
  sign?: 'debit' | 'credit';
  amountCents?: number;
  payment: { name: string; text?: string; partyId: string; party?: 'vendor' | 'customer'; /** #249 – the rule marks the line as a Batch Payment (no vendor) */ batch?: boolean };
  /** #239 – the Vendors & Customers entry this rule points to: editing that entry updates the name, ID and type here */
  partyRef?: string;
  /** v12 – whose line it becomes when the rule fills it in (a line that has an owner keeps it) */
  responsible?: string;
  uses: number;
  lastUsed?: string;
  source?: 'user';
}

/** #239 – a saved vendor or customer (Vendors & Customers tab): payment rules point to one instead of repeating its name and ID. Shared by all companies. */
export interface Party { id: string; name: string; partyId: string; party?: 'vendor' | 'customer' }

export interface PeriodMeta {
  beginCents?: number;       // bank beginning balance
  bankEndCents?: number;     // bank ending balance
  bankEndDate?: string;      // date the ending balance is as of
  sapBankCents?: number;     // SAP bank balance (book – incl. outstanding items). For non-clearing companies this is the current SAP balance.
  sapClearedCents?: number;  // SAP cleared bank balance (5129…) – the month-end tie-out number
  /** "the full statement is in": confirmed with this many of the month's Bank Transactions, the last one on `through`.
   *  More transactions imported afterwards (e.g. late pending items on the last day) undo the confirmation. */
  stmtComplete?: { through: string; count: number; at: string };
  /** when the rec workbook for this month was last exported */
  exportedAt?: string;
  /** closing day (cut-off, #186): the last date whose Bank Transactions belong to this month's rec. Blank = last day of the month. */
  closingDay?: string;
  /** end-of-day balances from bank files (RBC / Santander running balances, BAI closing ledger), by date – used for the closing-day balance */
  dayEnd?: Record<string, number>;
  /** Known variances (e.g. "Unreported Details"): standing differences between SAP and the bank-based expectation that are understood
   *  and accepted. `cents` = how far SAP is above (+) or below (−) what the rec expects – the same number as "Off by". They count in the
   *  tie-out, so the month ties, and they're listed on Month End and in the Excel export. Not tied to any company. */
  knownItems?: KnownItem[];
  /** first transaction date of the bank file the beginning balance came from (#167): a file starting later doesn't overwrite it */
  beginFrom?: string;
}

/** #301 – a known variance is a standing item: it is filed under the month it was entered and counts in that month and every month after,
 *  until it is resolved (`until`: the last month it counts in). Earlier months keep their history. */
export interface KnownItem { id: string; label: string; cents: number; note?: string; until?: string }

export interface Prefs {
  theme?: 'auto' | 'light' | 'dark';
  /** the accent: Emovis pink (default) or monochrome */
  color?: 'pink' | 'mono';
  backupEvery?: number;      // remind to download a backup after this many changes
  backupRequired?: number;   // after this many changes the app stops until you save a backup (a forced checkpoint)
  clearingText?: string;     // text on clearing lines
  sapUserOwner?: Record<string, string>;   // SAP user name -> person (overrides what's learned from past matches)
  /** person -> company codes they work on (#194); a person who isn't listed works on every company */
  ownerCompanies?: Record<string, string[]>;
  /** order of the company buttons in the top bar (company codes); companies not listed come after, in their usual order (#209) */
  companyOrder?: string[];
  /** v12 – descriptions the owner doesn't want a rule suggested for (see missingRules) */
  noRule?: string[];
  me?: string;               // which person in the people list is using this copy of the app (default: the first one)
  /** company name printed in bank exports (normalised, see accountNameKey) -> company code, learned on import */
  accountNames?: Record<string, string>;
}

export interface Store {
  version: number;
  entities: Entity[];
  bank: BankTxn[];
  sap: SapItem[];
  rules: Rule[];
  /** payment rules (#218); absent in older data = none */
  payRules?: PayRule[];
  /** saved vendors and customers (#239); absent in older data (version 1) until migrated */
  parties?: Party[];
  meta: Record<string, PeriodMeta>;     // key: `${entity}|${yyyy-mm}`
  people: string[];
  /** Unused since v9.19 (#254): notes, payees and owners are no longer remembered here (always empty after the version 3 migration; kept so older backups still load). */
  vendor: Record<string, unknown>;
  prefs: Prefs;
  /** Bank Transactions removed as duplicate imports */
  removed?: RemovedTxn[];
  /** #317 – General Ledger lines removed by hand */
  removedSap?: RemovedSap[];
  updated?: string;
  [extra: string]: unknown;  // fields written by newer versions are kept, never dropped
}

export interface RawTxn {
  date: string;
  type: string;
  desc: string;
  cents: number;
  balanceCents?: number;
  srcKey: string;
}
export interface RawSap {
  doc: string; date: string; cents: number; text: string; header: string; assignment: string;
  gl: string; ref: string; user: string; cleared: boolean;
}
export interface ImportResult {
  kind: 'santander' | 'rbc' | 'bai' | 'table' | 'sap' | 'recbook' | 'unknown';
  account?: string;
  /** the company name the bank prints on every row (Santander AccountNickname, RBC Company Name, BAI Account Name) – a name, never an account number */
  accountName?: string;
  /** non-blank rows that look like transactions but whose date or amount couldn't be read (the row's text) */
  skipped?: string[];
  entityHint?: string;
  /** a finished rec workbook (kind 'recbook') – loaded as history and used to complete Month End (#197) */
  rec?: RecWorkbook;
  txns: RawTxn[];
  sap: RawSap[];
  openingCents?: number;
  closingCents?: number;
  closingDate?: string;
  /** end-of-day balances in the file (date -> cents), when it has them */
  dayEnd?: Record<string, number>;
  warnings: string[];
}
