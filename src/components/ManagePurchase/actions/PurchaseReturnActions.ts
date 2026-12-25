'use server'

import { prisma } from '@/lib/prisma'
import { Prisma } from '@/generated/prisma/client'
import { getShopScope } from '@/lib/getShopScope'
import { logActivity } from '@/lib/auditLog'
import { sessionHasPermission } from '@/lib/serverPermissions'
import { toFriendlyError } from '@/lib/friendlyError'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { nextPurchaseReturnNumber } from '@/lib/documentNumbers'
import { traceLines } from '@/lib/purchaseEdit'
import type { DetailRow, BatchRow } from '@/lib/purchaseEdit'
import {
  lineLimits, planReturn, planCancel, statusAfter, r1, r2,
  RETURN_REASONS, SETTLEMENTS,
} from '@/lib/purchaseReturn'
import type { ReturnLineLimits, ReturnRequestItem, ReturnLineState } from '@/lib/purchaseReturn'
import { recalcPurchaseDue } from '@/lib/dueBalance'

// NOTE: a 'use server' file may only export async functions (types are fine).

const RETURN_PERMISSION = 'action:return-purchase'
const VIEW_PERMISSION = 'action:view-purchase-invoice'

type Db = {
  $queryRaw: (query: TemplateStringsArray, ...values: any[]) => PromiseLike<any>
  $executeRaw: (query: TemplateStringsArray, ...values: any[]) => PromiseLike<number>
}

/** A user-facing problem; thrown inside the transaction it rolls everything back. */
class ReturnError extends Error {}

export type PurchaseReturnRecord = {
  return_id: number
  return_number: string
  return_type: 'return' | 'cancel'
  reason: string
  settlement: string
  note: string | null
  total: number
  returned_by: string
  return_date: string
  items: { product_name: string; product_code: string; qty: number; unit_price: number; sub_total: number; from_stock: boolean }[]
}

export type PurchaseReturnInfo = {
  purchase_id: number
  purchase_order_number: string
  supplier_name: string
  status: string
  grand_total: number
  returned_amount: number
  net_total: number
  due_amount: number        // still owed to the supplier — a return comes off it first
  lines: ReturnLineLimits[]
  returns: PurchaseReturnRecord[]
  canReturn: boolean        // this user may return / cancel, and it is their franchise's purchase
  cancelBlockReason: string | null
}

async function userName(): Promise<string> {
  const session = await getServerSession(authOptions)
  return session?.user?.name || session?.user?.email || 'Unknown'
}

/** Everything about a purchase needed to work out what can still go back. */
async function loadLines(db: Db, purchaseId: number, shopId: number, lock: boolean) {
  const headerRows: any[] = lock
    ? await db.$queryRaw`
        SELECT purchase_id, purchase_order_number, supplier_id, supplier_name, grand_total, returned_amount, status, shop_id, due_amount
        FROM tbl_purchase WHERE purchase_id = ${purchaseId} AND shop_id = ${shopId} LIMIT 1 FOR UPDATE`
    : await db.$queryRaw`
        SELECT purchase_id, purchase_order_number, supplier_id, supplier_name, grand_total, returned_amount, status, shop_id, due_amount
        FROM tbl_purchase WHERE purchase_id = ${purchaseId} AND shop_id = ${shopId} LIMIT 1`
  const h = headerRows[0]
  if (!h) return null

  const detailRows: any[] = await db.$queryRaw`
    SELECT purchase_product_id, product_id, product_code, product_name, qty, unit_price
    FROM tbl_purchase_product WHERE purchase_id = ${purchaseId} ORDER BY purchase_product_id`
  const batchRows: any[] = lock
    ? await db.$queryRaw`
        SELECT batch_id, product_id, batch_number, qty, qty_remaining, buying_price, selling_price, expiry_date
        FROM tbl_purchase_batch WHERE purchase_id = ${purchaseId} FOR UPDATE`
    : await db.$queryRaw`
        SELECT batch_id, product_id, batch_number, qty, qty_remaining, buying_price, selling_price, expiry_date
        FROM tbl_purchase_batch WHERE purchase_id = ${purchaseId}`
  const returnedRows: any[] = await db.$queryRaw`
    SELECT ri.purchase_product_id, ri.from_stock, SUM(ri.qty) AS qty
    FROM tbl_purchase_return_item ri JOIN tbl_purchase_return r ON r.return_id = ri.return_id
    WHERE r.purchase_id = ${purchaseId}
    GROUP BY ri.purchase_product_id, ri.from_stock`

  const details: DetailRow[] = detailRows.map(r => ({
    purchase_product_id: Number(r.purchase_product_id),
    product_id: Number(r.product_id),
    product_code: String(r.product_code),
    product_name: String(r.product_name),
    qty: Number(r.qty),
    unit_price: Number(r.unit_price),
  }))
  const batches: BatchRow[] = batchRows.map(r => ({
    batch_id: Number(r.batch_id),
    product_id: Number(r.product_id),
    batch_number: String(r.batch_number),
    qty: Number(r.qty),
    qty_remaining: Number(r.qty_remaining),
    buying_price: Number(r.buying_price),
    selling_price: Number(r.selling_price),
    expiry_date: null,
  }))

  const productIds = Array.from(new Set(details.map(d => d.product_id)))
  const stockRows: any[] = productIds.length === 0 ? [] : lock
    ? await db.$queryRaw`
        SELECT product_id, product_quantity FROM tbl_inventory
        WHERE shop_id = ${shopId} AND product_id IN (${joinIds(productIds)}) FOR UPDATE`
    : await db.$queryRaw`
        SELECT product_id, product_quantity FROM tbl_inventory
        WHERE shop_id = ${shopId} AND product_id IN (${joinIds(productIds)})`
  const stock = new Map<number, number>(stockRows.map(s => [Number(s.product_id), Number(s.product_quantity)]))

  const traced = traceLines(details, batches)
  const states: ReturnLineState[] = traced.map(t => {
    const ret = (fromStock: boolean) => Number(returnedRows.find(x => Number(x.purchase_product_id) === t.purchase_product_id && Boolean(Number(x.from_stock)) === fromStock)?.qty ?? 0)
    return {
      purchase_product_id: t.purchase_product_id,
      product_id: t.product_id,
      product_code: t.product_code,
      product_name: t.product_name,
      unit_price: t.unit_price,
      bought: t.qty,
      // the line's own batch says how much went into sellable stock (the rest arrived damaged)
      arrivedInStock: t.batch ? Math.min(t.batch.qty, t.qty) : t.qty,
      returnedFromStock: r1(ret(true)),
      returnedDamaged: r1(ret(false)),
    }
  })

  return {
    header: {
      purchase_id: Number(h.purchase_id),
      purchase_order_number: String(h.purchase_order_number),
      supplier_id: Number(h.supplier_id),
      supplier_name: String(h.supplier_name),
      grand_total: Number(h.grand_total),
      returned_amount: Number(h.returned_amount ?? 0),
      status: String(h.status ?? 'active'),
      due_amount: Number(h.due_amount ?? 0),
    },
    traced,
    limits: lineLimits(states, stock),
  }
}

// Prisma's tagged template can't spread an array into IN (...) by itself.
function joinIds(ids: number[]) {
  return Prisma.join(ids.map(i => Number(i)))
}

async function fetchReturns(purchaseId: number): Promise<PurchaseReturnRecord[]> {
  const rows = await prisma.tbl_purchase_return.findMany({
    where: { purchase_id: purchaseId },
    orderBy: { return_id: 'asc' },
    include: { items: { orderBy: { return_item_id: 'asc' } } },
  })
  return rows.map(r => ({
    return_id: r.return_id,
    return_number: r.return_number,
    return_type: r.return_type === 'cancel' ? 'cancel' : 'return',
    reason: r.reason,
    settlement: r.settlement,
    note: r.note,
    total: Number(r.total),
    returned_by: r.returned_by,
    return_date: r.return_date.toISOString(),
    items: r.items.map(i => ({
      product_name: i.product_name,
      product_code: i.product_code,
      qty: Number(i.qty),
      unit_price: Number(i.unit_price),
      sub_total: Number(i.sub_total),
      from_stock: Boolean(i.from_stock),
    })),
  }))
}

/** What has been returned, and what can still go back (for the invoice page and the return screen). */
export async function FetchPurchaseReturnInfo(purchaseId: number): Promise<{ ok: true; data: PurchaseReturnInfo } | { ok: false; error: string }> {
  try {
    if (!(await sessionHasPermission(VIEW_PERMISSION, 'view'))) return { ok: false, error: 'You do not have permission to view purchase invoices.' }
    if (!Number.isInteger(purchaseId) || purchaseId <= 0) return { ok: false, error: 'Purchase not found.' }
    const scope = await getShopScope()

    // Head Office can look at any franchise's purchase; a franchise only at its own.
    const owner = await prisma.tbl_purchase.findFirst({
      where: { purchase_id: purchaseId, ...(scope.isSuperAdmin || scope.shopId === null ? {} : { shop_id: scope.shopId }) },
      select: { shop_id: true },
    })
    if (!owner) return { ok: false, error: 'Purchase not found.' }

    const state = await loadLines(prisma, purchaseId, owner.shop_id, false)
    if (!state) return { ok: false, error: 'Purchase not found.' }
    const canReturn = !scope.isSuperAdmin && scope.shopId === owner.shop_id && (await sessionHasPermission(RETURN_PERMISSION, 'edit'))
    const cancel = planCancel(state.limits)

    return {
      ok: true,
      data: {
        purchase_id: state.header.purchase_id,
        purchase_order_number: state.header.purchase_order_number,
        supplier_name: state.header.supplier_name,
        status: state.header.status,
        grand_total: state.header.grand_total,
        returned_amount: state.header.returned_amount,
        net_total: r2(state.header.grand_total - state.header.returned_amount),
        due_amount: state.header.due_amount,
        lines: state.limits,
        returns: await fetchReturns(purchaseId),
        canReturn: canReturn && state.header.status !== 'cancelled',
        cancelBlockReason: state.header.status === 'cancelled' ? 'This purchase is already cancelled.' : cancel.ok ? null : cancel.error,
      },
    }
  } catch (err) {
    console.error('FetchPurchaseReturnInfo failed:', err)
    return { ok: false, error: toFriendlyError(err) }
  }
}

export type ReturnPayload = {
  items: ReturnRequestItem[]
  reason: string
  settlement: string
  note?: string
}
export type ReturnResult = { success: true; return_id: number; return_number: string; total: number; status: string } | { success: false; message: string }

/** Send some items of a purchase back to the supplier. */
export async function ReturnPurchaseItems(purchaseId: number, payload: ReturnPayload): Promise<ReturnResult> {
  return runReturn(purchaseId, payload, false)
}

/** Cancel the whole purchase: everything still on it goes back to the supplier. */
export async function CancelPurchase(purchaseId: number, payload: Omit<ReturnPayload, 'items'>): Promise<ReturnResult> {
  return runReturn(purchaseId, { ...payload, items: [] }, true)
}

async function runReturn(purchaseId: number, payload: ReturnPayload, cancel: boolean): Promise<ReturnResult> {
  const fail = (message: string): ReturnResult => ({ success: false, message })
  try {
    if (!(await sessionHasPermission(RETURN_PERMISSION, 'edit'))) return fail('You do not have permission to return or cancel purchases.')
    const scope = await getShopScope()
    const shopId = scope.shopId
    if (!shopId || scope.isSuperAdmin) return fail('Only the franchise that made the purchase can return or cancel it.')
    if (!Number.isInteger(purchaseId) || purchaseId <= 0) return fail('Purchase not found.')

    const reason = String(payload?.reason ?? '').trim()
    if (!(RETURN_REASONS as readonly string[]).includes(reason)) return fail('Choose a reason.')
    const settlement = String(payload?.settlement ?? '')
    if (!SETTLEMENTS[settlement]) return fail('Choose how the supplier is settling this.')
    const note = String(payload?.note ?? '').trim().slice(0, 2000) || null
    const by = await userName()

    const outcome = await prisma.$transaction(async (tx) => {
      // Locks the purchase, its batches and the stock rows, so a sale in the
      // middle of a return can't make the numbers go wrong.
      const state = await loadLines(tx, purchaseId, shopId, true)
      if (!state) throw new ReturnError('Purchase not found.')
      if (state.header.status === 'cancelled') throw new ReturnError('This purchase is already cancelled.')

      const plan = cancel ? planCancel(state.limits) : planReturn(state.limits, payload.items)
      if (!plan.ok) throw new ReturnError(plan.error)

      const number = await nextPurchaseReturnNumber(shopId, tx)
      await tx.$executeRaw`
        INSERT INTO tbl_purchase_return (return_number, purchase_id, shop_id, supplier_id, supplier_name, return_type, reason, settlement, note, total, returned_by)
        VALUES (${number}, ${purchaseId}, ${shopId}, ${state.header.supplier_id}, ${state.header.supplier_name}, ${cancel ? 'cancel' : 'return'},
                ${reason}, ${settlement}, ${note}, CAST(${plan.total} AS DECIMAL(12,2)), ${by})`
      const idRows: any[] = await tx.$queryRaw`SELECT LAST_INSERT_ID() AS id`
      const returnId = Number(idRows[0]?.id)
      if (!returnId) throw new Error('Could not save the return.')

      for (const it of plan.items) {
        await tx.$executeRaw`
          INSERT INTO tbl_purchase_return_item (return_id, purchase_product_id, product_id, product_code, product_name, qty, unit_price, sub_total, from_stock)
          VALUES (${returnId}, ${it.purchase_product_id}, ${it.product_id}, ${it.product_code}, ${it.product_name},
                  CAST(${it.qty} AS DECIMAL(10,1)), CAST(${it.unit_price} AS DECIMAL(10,2)), CAST(${it.sub_total} AS DECIMAL(12,2)), ${it.from_stock})`
        if (!it.from_stock) continue

        // Out of the shop's stock — relative, and only if enough is still there.
        const changed = await tx.$executeRaw`
          UPDATE tbl_inventory SET product_quantity = product_quantity - CAST(${it.qty} AS DECIMAL(10,1))
          WHERE shop_id = ${shopId} AND product_id = ${it.product_id} AND product_quantity >= CAST(${it.qty} AS DECIMAL(10,1))`
        if (changed !== 1) throw new ReturnError(`${it.product_name}: not enough in stock any more. Refresh and try again.`)

        // And out of this purchase's own batch, as far as it still has stock.
        const line = state.traced.find(t => t.purchase_product_id === it.purchase_product_id)
        if (line?.batch) {
          await tx.$executeRaw`
            UPDATE tbl_purchase_batch
            SET qty_remaining = GREATEST(0, qty_remaining - CAST(${it.qty} AS DECIMAL(10,1)))
            WHERE batch_id = ${line.batch.batch_id}`
        }
      }

      const returnedAmount = r2(state.header.returned_amount + plan.total)
      const status = statusAfter(state.header.grand_total, returnedAmount, cancel)
      await tx.$executeRaw`
        UPDATE tbl_purchase SET returned_amount = CAST(${returnedAmount} AS DECIMAL(12,2)), status = ${status}
        WHERE purchase_id = ${purchaseId}`

      // Goods sent back come off what is still owed to the supplier first.
      const due = await recalcPurchaseDue(purchaseId, tx)
      const offDue = r2(due.before - due.after)
      if (offDue > 0.004) {
        await tx.tbl_due_payment.create({
          data: {
            shop_id: shopId, kind: 'supplier', purchase_id: purchaseId, party_name: state.header.supplier_name,
            entry_type: 'return', amount: offDue, payment_method: 'return', reference: number,
            note: cancel ? 'Purchase cancelled — taken off the amount owed' : 'Returned goods taken off the amount owed',
            created_by: by,
          },
        })
      }

      return { returnId, number, total: plan.total, status, orderNumber: state.header.purchase_order_number, count: plan.items.length, offDue }
    }, { timeout: 20000 })

    await logActivity({
      action: cancel ? 'purchase.cancel' : 'purchase.return',
      entityType: 'purchase',
      entityId: purchaseId,
      description: (cancel
        ? `Purchase ${outcome.orderNumber} cancelled (${outcome.number}) — ${outcome.total.toFixed(2)} back to supplier, reason: ${reason}`
        : `Returned ${outcome.count} item(s) of purchase ${outcome.orderNumber} to supplier (${outcome.number}) — ${outcome.total.toFixed(2)}, reason: ${reason}`)
        + (outcome.offDue > 0 ? ` — ${outcome.offDue.toFixed(2)} taken off the amount owed` : ''),
      shopIdOverride: shopId,
    })

    return { success: true, return_id: outcome.returnId, return_number: outcome.number, total: outcome.total, status: outcome.status }
  } catch (err) {
    if (err instanceof ReturnError) return fail(err.message)
    console.error('Purchase return failed:', err)
    return fail(toFriendlyError(err))
  }
}
