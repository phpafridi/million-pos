/**
 * Rules for sending goods back to a supplier — pure functions, no database,
 * so they can be tested on their own and shared by the server actions and the
 * return screen.
 *
 * Per purchase line:
 *   bought          what the purchase line says was bought (and paid for)
 *   arrivedInStock  how much of it went into sellable stock (the rest arrived
 *                   damaged). Known from the line's own stock batch; without
 *                   one, all of it is assumed to have gone into stock.
 *   returned...     what earlier returns already sent back, split by source
 *
 * A return can take:
 *   from stock      up to arrivedInStock − returnedFromStock, and never more
 *                   than is in stock right now (shared by all lines of the
 *                   same product)
 *   not from stock  damaged goods that are already out of sellable stock: up
 *                   to whatever is left of the line after that
 * and never more, in total, than bought − already returned.
 */

export type ReturnLineState = {
  purchase_product_id: number
  product_id: number
  product_code: string
  product_name: string
  unit_price: number
  bought: number
  arrivedInStock: number
  returnedFromStock: number
  returnedDamaged: number
}

export type ReturnLineLimits = ReturnLineState & {
  returned: number      // already sent back (both sources)
  left: number          // can still be returned in total
  maxFromStock: number  // of which can come out of stock now
  inStock: number       // current stock of this product (whole shop)
}

export type ReturnRequestItem = { purchase_product_id: number; qty: number; from_stock: boolean }

export type PlannedReturnItem = {
  purchase_product_id: number
  product_id: number
  product_code: string
  product_name: string
  qty: number
  unit_price: number
  sub_total: number
  from_stock: boolean
}

const tenths = (n: number) => Math.round(n * 10)
export const r1 = (n: number) => tenths(n) / 10
export const r2 = (n: number) => Math.round(n * 100) / 100

export function lineLimits(lines: ReturnLineState[], stockByProduct: Map<number, number>): ReturnLineLimits[] {
  return lines.map(l => {
    const returned = r1(l.returnedFromStock + l.returnedDamaged)
    const left = Math.max(0, r1(l.bought - returned))
    const inStock = Math.max(0, r1(stockByProduct.get(l.product_id) ?? 0))
    const stockLeftOnLine = Math.max(0, r1(l.arrivedInStock - l.returnedFromStock))
    const maxFromStock = Math.max(0, Math.min(stockLeftOnLine, inStock, left))
    return { ...l, returned, left, maxFromStock: r1(maxFromStock), inStock }
  })
}

export type PlanResult = { ok: true; items: PlannedReturnItem[]; total: number } | { ok: false; error: string }

/** Checks a requested return against the limits and prices it. */
export function planReturn(limits: ReturnLineLimits[], request: ReturnRequestItem[]): PlanResult {
  if (!Array.isArray(request)) return { ok: false, error: 'Invalid request.' }
  const byLine = new Map(limits.map(l => [l.purchase_product_id, l]))

  // add up what is asked per line and source (the same line may come twice)
  const asked = new Map<string, { line: ReturnLineLimits; qty: number; from_stock: boolean }>()
  for (const it of request) {
    const qty = Number(it?.qty)
    if (!Number.isFinite(qty) || qty < 0) return { ok: false, error: 'Enter a valid quantity.' }
    if (Math.abs(qty * 10 - Math.round(qty * 10)) > 1e-6) return { ok: false, error: 'Quantities can have at most one decimal place.' }
    if (tenths(qty) === 0) continue
    const line = byLine.get(Number(it.purchase_product_id))
    if (!line) return { ok: false, error: 'One of the items is not on this purchase.' }
    const key = `${line.purchase_product_id}:${it.from_stock ? 1 : 0}`
    const cur = asked.get(key) ?? { line, qty: 0, from_stock: Boolean(it.from_stock) }
    cur.qty = r1(cur.qty + qty)
    asked.set(key, cur)
  }
  if (asked.size === 0) return { ok: false, error: 'Enter a quantity to return for at least one item.' }

  // per line: total and from-stock limits
  const perLine = new Map<number, { stock: number; damaged: number }>()
  for (const a of asked.values()) {
    const p = perLine.get(a.line.purchase_product_id) ?? { stock: 0, damaged: 0 }
    if (a.from_stock) p.stock = r1(p.stock + a.qty); else p.damaged = r1(p.damaged + a.qty)
    perLine.set(a.line.purchase_product_id, p)
  }
  for (const [id, p] of perLine) {
    const l = byLine.get(id)!
    if (tenths(p.stock + p.damaged) > tenths(l.left)) {
      return { ok: false, error: `${l.product_name}: only ${l.left} can still be returned (bought ${l.bought}, already returned ${l.returned}).` }
    }
    if (tenths(p.stock) > tenths(l.maxFromStock)) {
      return { ok: false, error: l.maxFromStock > 0
        ? `${l.product_name}: only ${l.maxFromStock} can be taken out of stock (${l.inStock} in stock now). Mark the rest as damaged / not in stock if it is no longer on the shelf.`
        : `${l.product_name}: none of it is in stock to take out. If you are returning damaged goods that are already off the shelf, tick "Damaged / not in stock".` }
    }
  }
  // stock is shared by every line of the same product
  const stockPerProduct = new Map<number, number>()
  for (const [id, p] of perLine) {
    const l = byLine.get(id)!
    stockPerProduct.set(l.product_id, r1((stockPerProduct.get(l.product_id) ?? 0) + p.stock))
  }
  for (const [pid, q] of stockPerProduct) {
    const l = limits.find(x => x.product_id === pid)!
    if (tenths(q) > tenths(l.inStock)) return { ok: false, error: `${l.product_name}: only ${l.inStock} in stock now.` }
  }

  const items: PlannedReturnItem[] = Array.from(asked.values()).map(a => ({
    purchase_product_id: a.line.purchase_product_id,
    product_id: a.line.product_id,
    product_code: a.line.product_code,
    product_name: a.line.product_name,
    qty: a.qty,
    unit_price: a.line.unit_price,
    sub_total: r2(a.qty * a.line.unit_price),
    from_stock: a.from_stock,
  }))
  return { ok: true, items, total: r2(items.reduce((s, i) => s + i.sub_total, 0)) }
}

/**
 * Cancelling sends back everything that is left: the part still owed from
 * stock comes out of stock, the rest (arrived damaged / already off the
 * shelf) is returned without touching stock. Refused when stock that came
 * from this purchase has already been sold.
 */
export function planCancel(limits: ReturnLineLimits[]): PlanResult {
  const request: ReturnRequestItem[] = []
  const needPerProduct = new Map<number, number>()
  for (const l of limits) {
    if (tenths(l.left) === 0) continue
    const owedFromStock = Math.min(Math.max(0, r1(l.arrivedInStock - l.returnedFromStock)), l.left)
    if (owedFromStock > 0) {
      request.push({ purchase_product_id: l.purchase_product_id, qty: r1(owedFromStock), from_stock: true })
      needPerProduct.set(l.product_id, r1((needPerProduct.get(l.product_id) ?? 0) + owedFromStock))
    }
    const rest = r1(l.left - owedFromStock)
    if (rest > 0) request.push({ purchase_product_id: l.purchase_product_id, qty: rest, from_stock: false })
  }
  if (request.length === 0) return { ok: false, error: 'Everything on this purchase has already been returned.' }
  for (const [pid, need] of needPerProduct) {
    const l = limits.find(x => x.product_id === pid)!
    if (tenths(need) > tenths(l.inStock)) {
      const short = r1(need - l.inStock)
      return { ok: false, error: `Can't cancel: ${short} of ${l.product_name} from this purchase has already been sold (${l.inStock} left in stock, ${need} needed). Use "Return items" to send back what is left instead.` }
    }
  }
  return planReturn(limits, request)
}

/** Status of a purchase after its returns. */
export function statusAfter(grandTotal: number, returnedAmount: number, cancelled: boolean): string {
  if (cancelled) return 'cancelled'
  if (returnedAmount <= 0.005) return 'active'
  return returnedAmount >= grandTotal - 0.005 ? 'returned' : 'partly_returned'
}

export const RETURN_REASONS = ['Damaged', 'Wrong item', 'Expired / near expiry', 'Quality issue', 'Excess / over-supplied', 'Order cancelled', 'Other'] as const
export const SETTLEMENTS: Record<string, string> = {
  cash_refund: 'Cash refund received',
  credit_note: 'Credit note from supplier',
  bill_reduced: 'Bill reduced (not paid yet)',
}
export const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  partly_returned: 'Partly returned',
  returned: 'Returned',
  cancelled: 'Cancelled',
}
