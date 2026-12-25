// Keeps tbl_order.due_amount / tbl_purchase.due_amount in step with what
// happened (payments, refunds, purchase returns, cancels, edits).
// Server-only helpers (not a 'use server' file — never called from the browser).

import { prisma } from '@/lib/prisma'
import { getRefundsByOrder } from '@/lib/orderRefunds'
import { orderDue, purchaseDue, r2 } from '@/lib/dues'

type Db = Pick<typeof prisma, 'tbl_order' | 'tbl_purchase' | 'tbl_due_payment'>

async function paymentsTotal(db: Db, where: { order_id?: number; purchase_id?: number }) {
  const s = await db.tbl_due_payment.aggregate({ where: { ...where, entry_type: 'payment' }, _sum: { amount: true } })
  return Number(s._sum.amount ?? 0)
}

/** Works out a sale's due again and saves it. Returns the due before and after. */
export async function recalcOrderDue(orderId: number, db: Db = prisma) {
  const o = await db.tbl_order.findUnique({
    where: { order_id: orderId },
    select: { grand_total: true, paid_amount: true, due_amount: true, order_status: true },
  })
  if (!o) return { before: 0, after: 0 }
  const before = Number(o.due_amount)
  if (o.paid_amount === null) return { before, after: before }
  const refunded = (await getRefundsByOrder([orderId])).get(orderId)?.amount ?? 0
  const after = orderDue({
    grand_total: Number(o.grand_total), paid_amount: Number(o.paid_amount), order_status: o.order_status,
    refunded, payments: await paymentsTotal(db, { order_id: orderId }),
  })
  if (Math.abs(after - before) > 0.004) await db.tbl_order.update({ where: { order_id: orderId }, data: { due_amount: after } })
  return { before: r2(before), after }
}

/** Works out a purchase's due again and saves it. Returns the due before and after. */
export async function recalcPurchaseDue(purchaseId: number, db: Db = prisma) {
  const p = await db.tbl_purchase.findUnique({
    where: { purchase_id: purchaseId },
    select: { grand_total: true, returned_amount: true, paid_amount: true, due_amount: true, status: true },
  })
  if (!p) return { before: 0, after: 0 }
  const before = Number(p.due_amount)
  if (p.paid_amount === null) return { before, after: before }
  const after = purchaseDue({
    grand_total: Number(p.grand_total), returned_amount: Number(p.returned_amount), paid_amount: Number(p.paid_amount),
    status: p.status, payments: await paymentsTotal(db, { purchase_id: purchaseId }),
  })
  if (Math.abs(after - before) > 0.004) await db.tbl_purchase.update({ where: { purchase_id: purchaseId }, data: { due_amount: after } })
  return { before: r2(before), after }
}
