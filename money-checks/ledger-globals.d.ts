/* Types for the app's ledger (money-checks/types.cjs). The ledger functions in app/plumb.js name these in one-line
   JSDoc comments; this file says what a money record holds, and which of the page's other globals the ledger reads.
   Amounts are dollars that are always a whole number of cents (M-1), sometimes text from an older phone, with an
   optional whole-cents twin under the same name plus "C" (amount and amountC, total and totalC). */
type Dollars = number | string | null | undefined;
interface Payment { id?: string | number; amount?: Dollars; amountC?: number; date?: string; note?: string; label?: string; voidedAt?: number | null; voidReason?: string; voidedBy?: string }
interface InvItem { id?: string; label?: string; amount?: Dollars; amountC?: number; adj?: boolean; selId?: string | number | null; coId?: string; drawId?: string; note?: string }
interface Invoice { id: string; no?: string; num?: string; title?: string; lines?: unknown; status?: string; items?: InvItem[]; total?: Dollars; totalC?: number;
  payments?: Payment[]; approvedAt?: number | null; approvedTotal?: number; approvedBy?: string; paidAt?: number | null; voidedAt?: number; voidReason?: string; due?: string; t?: number }
interface CostAdd { amount?: Dollars; t?: number; note?: string }
interface Cost { id: string | number; rt?: string; kind?: string; amount?: Dollars; budget?: Dollars; expect?: Dollars; lineId?: string; toward?: string | number; adds?: CostAdd[]; label?: string; name?: string; payee?: string }
interface Selection { id: string | number; [k: string]: any }
/** A house as the phone holds it. An old house can hold an empty (null) invoice entry; every ledger reader skips it. */
interface House { id: string | number; invoices?: Invoice[]; payments?: Payment[]; selections?: Selection[]; costs?: Cost[]; contractC?: any; [k: string]: any }
/** What parseMoney understood from what a person typed. */
interface MoneyRead { ok: boolean; cents?: number | null; text?: string; why?: string; blank?: boolean }
/** One budget line's money (costLineRollup). */
interface LineMoney { budget: number; committed: number; spent: number; exposure: number; projected: number; expect: number; overpaid: number; overflow: number; paidOver: boolean; remaining: number; over: boolean }

/** The homeowner's money in whole cents (billCents): what clientLedger and billingSummary both read. */
interface BillCents { ups: number; crs: number; net: number; billed: number; invPaid: number; paid: number; coB: number; drB: number; base: number; orphan: boolean; contract: number; owes: number; out: number; waiting: number }

/* the page's other globals the ledger reads */
declare var state: { session?: { role?: string } | null; projects: House[] };
declare function P(): House;
declare function selCharge(s: Selection, p?: House): unknown;
declare function chargeState(c: unknown): { waiting: number; counted: number };
declare function invOverdue(inv: Invoice): boolean;
declare function moneyStampWho(p: House): { sel: boolean; inv: boolean; pay: boolean; cost: boolean };   // which records this phone stamps cents twins on
declare function invPayNoId(x: Payment | null | undefined): boolean;
declare function invPayPrint(pm: Payment): string;
declare function costLines(p: House): any[];   // budget lines (rt 'line'); read loosely: a missing line reads as {}
declare function costActuals(p: House, lineId?: string): Cost[];
declare function costContracts(p: House, lineId?: string): Cost[];
declare const CO: { allowed(): boolean; attach(p: House): void; list(sid: string | number): { status?: string; amountC?: unknown }[] };
declare const COH: { allowed(p?: House): boolean; attach(p: House): void; list(sid: string | number): { status?: string; amountC?: unknown }[] };
