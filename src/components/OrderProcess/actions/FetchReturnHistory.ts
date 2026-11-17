'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope, scopeWhere } from '@/lib/getShopScope'
import { paidShare } from '@/lib/refundMath'

export type ReturnHistoryRow = {
  return_id: number
  return_no: string
  date: string
  type: 'refund' | 'exchange'
  order_id: number
  invoice: string
  customer: string
  shop: string
  returned: { name: string; code: string; qty: number; value: number }[]
  given: { name: string; code: string; qty: number; value: number }[]
  method: string | null
  amount: number        // refund: money given back · exchange: price difference (new − discount − returned)
  discount: number      // exchange: discount given (Rs) · refund: sale discount share kept back (list − refunded)
  processed_by: string
  note: string
}

export type ReturnHistory = {
  rows: ReturnHistoryRow[]
  totals: {
    refunds: number; refundPcs: number; refunded: number
    exchanges: number; exchangePcs: number; exchangeDiff: number
  }
}

const METHOD: Record<string, string> = {
  cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', easypaisa: 'Easypaisa', jazzcash: 'JazzCash', store_credit: 'Store credit',
}
const r2 = (n: number) => Math.round(n * 100) / 100

/** Every refund and exchange in a date range, item by item — own franchise, or all for Head Office. */
export async function FetchReturnHistory(startDate: string, endDate: string, type: 'all' | 'refund' | 'exchange' = 'all'): Promise<ReturnHistory> {
  const empty: ReturnHistory = { rows: [], totals: { refunds: 0, refundPcs: 0, refunded: 0, exchanges: 0, exchangePcs: 0, exchangeDiff: 0 } }
  try {
    const start = new Date(startDate); start.setHours(0, 0, 0, 0)
    const end = new Date(endDate); end.setHours(23, 59, 59, 999)
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return empty
    const scope = await getShopScope()

    const returns = await prisma.tbl_return.findMany({
      where: {
        ...scopeWhere(scope),
        return_date: { gte: start, lte: end },
        ...(type === 'refund' ? { return_type: 'payment' } : type === 'exchange' ? { return_type: 'exchange' } : {}),
      },
      include: {
        shop: { select: { shop_name: true } },
        order: { select: { order_id: true, order_number: true, order_no: true, customer_name: true, grand_total: true, sub_total: true, invoices: { select: { invoice_number: true } } } },
        items: true,
      },
      orderBy: { return_date: 'asc' },
    })

    const rows: ReturnHistoryRow[] = returns.map(r => {
      const isRefund = r.return_type === 'payment'
      const share = isRefund ? paidShare(Number(r.order.grand_total), Number(r.order.sub_total)) : 1
      const map = (i: typeof r.items[number]) => ({ name: i.product_name, code: i.product_code, qty: Number(i.qty), value: r2(Number(i.sub_total) * share) })
      const returned = r.items.filter(i => i.item_type === 'returned').map(map)
      const given = r.items.filter(i => i.item_type === 'exchange').map(map)
      const retVal = returned.reduce((s, i) => s + i.value, 0)
      const givenVal = given.reduce((s, i) => s + i.value, 0)
      const listed = r.items.filter(i => i.item_type === 'returned').reduce((s, i) => s + Number(i.sub_total), 0)
      const discount = isRefund ? r2(listed - retVal) : r2(Number(r.exchange_discount ?? 0))
      return {
        return_id: r.return_id,
        return_no: `RET-${r.return_no}`,
        date: r.return_date.toISOString(),
        type: isRefund ? 'refund' : 'exchange',
        order_id: r.order.order_id,
        invoice: r.order.invoices[0]?.invoice_number || r.order.order_number || String(r.order.order_no),
        customer: r.order.customer_name || 'walkin',
        shop: r.shop?.shop_name || '',
        returned,
        given,
        method: isRefund ? (METHOD[r.refund_method || 'cash'] || r.refund_method || 'Cash') : null,
        amount: r2(isRefund ? retVal : givenVal - discount - retVal),
        discount,
        processed_by: r.processed_by,
        note: r.note || '',
      }
    })

    const refunds = rows.filter(r => r.type === 'refund')
    const exchanges = rows.filter(r => r.type === 'exchange')
    const pcs = (list: ReturnHistoryRow[]) => list.reduce((s, r) => s + r.returned.reduce((a, i) => a + i.qty, 0), 0)
    return {
      rows,
      totals: {
        refunds: refunds.length, refundPcs: pcs(refunds), refunded: r2(refunds.reduce((s, r) => s + r.amount, 0)),
        exchanges: exchanges.length, exchangePcs: pcs(exchanges), exchangeDiff: r2(exchanges.reduce((s, r) => s + r.amount, 0)),
      },
    }
  } catch (err) {
    console.error('FetchReturnHistory error:', err)
    return empty
  }
}
