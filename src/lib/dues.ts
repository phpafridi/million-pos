// Part payments and dues — pure rules shared by the till, purchases, returns
// and the Dues page. No database access here.
//
// A sale / purchase that was not paid in full keeps:
//   paid_amount — what was paid at the time (NULL = paid in full: every older record)
//   due_amount  — what is still owed now
// The due is always worked out the same way, so returns, cancels and edits
// can never leave it wrong:
//   sale:     grand total − refunded (as paid) − paid at sale − later payments
//   purchase: grand total − returned to supplier − paid at purchase − later payments
// (never below 0; a cancelled sale or purchase owes nothing).

export const DUE_PAYMENT_METHODS: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank transfer',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
  card: 'Card',
  cheque: 'Cheque',
}

export const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/** Walk-in / anonymous customers can't carry a due — nobody would know who owes it. */
export function isWalkInCustomer(customerId: number | null | undefined, name: string | null | undefined) {
  if (!customerId || customerId <= 0) return true
  const n = String(name || '').trim().toLowerCase().replace(/[\s_-]+/g, '')
  return n === '' || n === 'walkin' || n === 'walkingclient' || n === 'walkinclient' || n === 'walkincustomer'
}

/** What a part payment leaves: paid (never more than the total), due, and change to hand back. */
export function splitPayment(total: number, paidInput: number) {
  const t = r2(Math.max(0, Number(total) || 0))
  const given = r2(Math.max(0, Number(paidInput) || 0))
  const paid = Math.min(given, t)
  return { paid, due: r2(t - paid), change: r2(Math.max(0, given - t)) }
}

export function orderDue(o: { grand_total: number; paid_amount: number | null; order_status: number; refunded: number; payments: number }) {
  if (o.paid_amount === null || o.paid_amount === undefined) return 0
  if (o.order_status === 1) return 0 // cancelled
  return r2(Math.max(0, Number(o.grand_total) - Number(o.refunded) - Number(o.paid_amount) - Number(o.payments)))
}

export function purchaseDue(p: { grand_total: number; returned_amount: number; paid_amount: number | null; status: string; payments: number }) {
  if (p.paid_amount === null || p.paid_amount === undefined) return 0
  if (p.status === 'cancelled') return 0
  return r2(Math.max(0, Number(p.grand_total) - Number(p.returned_amount) - Number(p.paid_amount) - Number(p.payments)))
}

/** Checks an amount someone wants to record against a due. Returns an error message, or null when fine. */
export function checkDuePayment(amount: number, due: number): string | null {
  const a = Number(amount)
  if (!Number.isFinite(a) || a <= 0) return 'Enter the amount paid.'
  if (r2(a) > r2(due) + 0.005) return `That is more than the balance due (${r2(due).toFixed(2)}).`
  return null
}

/**
 * How a refund on a sale with a due is settled: first it comes off what the
 * customer still owes, only the rest is handed back.
 */
export function refundAgainstDue(refund: number, due: number) {
  const offDue = r2(Math.min(Math.max(0, refund), Math.max(0, due)))
  return { offDue, cashBack: r2(Math.max(0, refund - offDue)) }
}
