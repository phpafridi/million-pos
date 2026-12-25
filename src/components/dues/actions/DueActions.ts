'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/getShopScope'
import { sessionHasPermission } from '@/lib/serverPermissions'
import { logActivity } from '@/lib/auditLog'
import { toFriendlyError } from '@/lib/friendlyError'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { paymentAccountLabel } from '@/lib/paymentAccountLabel'
import { checkDuePayment, DUE_PAYMENT_METHODS, r2 } from '@/lib/dues'
import { recalcOrderDue, recalcPurchaseDue } from '@/lib/dueBalance'
import { getRefundsByOrder } from '@/lib/orderRefunds'

// NOTE: a 'use server' file may only export async functions (types are fine).

const PAGE = '/dashboard/dues'        // see what customers owe and what is owed to suppliers
const RECEIVE = 'action:receive-due'  // record a payment against a due

export type DueKind = 'customer' | 'supplier'

export type DueRow = {
  kind: DueKind
  id: number                // order_id or purchase_id
  number: string            // invoice / purchase number shown to people
  party_id: number
  party_name: string
  party_phone: string
  shop_id: number
  shop_name: string
  date: string              // ISO
  total: number             // what the sale / purchase is worth now (after refunds / returns)
  paid_at_start: number
  received_later: number    // later payments
  taken_off_by_returns: number
  due: number
  last_payment_at: string | null
  status: string            // order / purchase status, for a badge
}

export type DueEntry = {
  payment_id: number
  entry_type: 'payment' | 'return'
  amount: number
  payment_method: string
  method_label: string
  payment_account_label: string | null
  reference: string | null
  note: string | null
  created_by: string
  paid_at: string
}

type Result<T = {}> = ({ success: true } & T) | { success: false; message: string }

async function userName() {
  const s = await getServerSession(authOptions)
  return s?.user?.name || s?.user?.email || 'Unknown'
}

function entryOut(p: any): DueEntry {
  return {
    payment_id: p.payment_id,
    entry_type: p.entry_type === 'return' ? 'return' : 'payment',
    amount: Number(p.amount),
    payment_method: p.payment_method,
    method_label: p.entry_type === 'return' ? 'Return' : (DUE_PAYMENT_METHODS[p.payment_method] || p.payment_method),
    payment_account_label: p.payment_account_label ?? null,
    reference: p.reference ?? null,
    note: p.note ?? null,
    created_by: p.created_by,
    paid_at: p.paid_at.toISOString(),
  }
}

export type DueListResult =
  | { success: true; rows: DueRow[]; scopeLabel: string; canReceive: boolean }
  | { success: false; message: string }

/**
 * Sales a customer still owes on, or purchases the shop still owes a supplier on.
 * show: 'open' (still owed), 'settled' (part-paid ones now cleared) or 'all'.
 * A franchise sees its own; Head Office all, or one franchise.
 */
export async function FetchDues(kind: DueKind, show: 'open' | 'settled' | 'all' = 'open', shopIdFilter?: number | null): Promise<DueListResult> {
  try {
    if (!(await sessionHasPermission(PAGE, 'view'))) return { success: false, message: 'You do not have permission to view dues.' }
    const scope = await getShopScope()
    const allShops = scope.isSuperAdmin || scope.shopId === null
    const shopId = allShops ? (shopIdFilter ? Number(shopIdFilter) : null) : Number(scope.shopId)
    const dueWhere = show === 'open' ? { due_amount: { gt: 0 } } : show === 'settled' ? { due_amount: 0 } : {}

    const shops = await prisma.tbl_shop.findMany({ select: { shop_id: true, shop_name: true } })
    const shopName = new Map(shops.map(s => [s.shop_id, s.shop_name]))
    const canReceive = !allShops && (await sessionHasPermission(RECEIVE, 'edit'))
    const scopeLabel = shopId ? (shopName.get(shopId) || 'Franchise') : 'All franchises'

    // Sums of later payments / return deductions, per sale or purchase
    const sums = async (field: 'order_id' | 'purchase_id', ids: number[]) => {
      const m = new Map<number, { paid: number; returns: number; last: Date | null }>()
      if (!ids.length) return m
      const entries = await prisma.tbl_due_payment.findMany({
        where: { [field]: { in: ids } },
        select: { order_id: true, purchase_id: true, amount: true, entry_type: true, paid_at: true },
      })
      for (const e of entries) {
        const id = Number(field === 'order_id' ? e.order_id : e.purchase_id)
        const cur = m.get(id) ?? { paid: 0, returns: 0, last: null }
        if (e.entry_type === 'return') cur.returns += Number(e.amount)
        else { cur.paid += Number(e.amount); if (!cur.last || e.paid_at > cur.last) cur.last = e.paid_at }
        m.set(id, cur)
      }
      return m
    }

    if (kind === 'customer') {
      const orders = await prisma.tbl_order.findMany({
        where: { paid_amount: { not: null }, ...dueWhere, ...(shopId ? { shop_id: shopId } : {}) },
        select: {
          order_id: true, order_number: true, order_no: true, shop_id: true, customer_id: true, customer_name: true, customer_phone: true,
          order_date: true, grand_total: true, paid_amount: true, due_amount: true, order_status: true,
          invoices: { select: { invoice_number: true }, take: 1 },
        },
        orderBy: { order_date: 'desc' },
        take: 5000,
      })
      const ids = orders.map(o => o.order_id)
      const [s, refunds] = await Promise.all([sums('order_id', ids), getRefundsByOrder(ids)])
      const STATUS: Record<number, string> = { 1: 'Cancelled', 2: 'Completed', 3: 'Refunded', 4: 'Exchanged' }
      return {
        success: true, scopeLabel, canReceive,
        rows: orders.map(o => {
          const x = s.get(o.order_id)
          return {
            kind: 'customer' as const,
            id: o.order_id,
            number: o.invoices[0]?.invoice_number || o.order_number || String(o.order_no),
            party_id: o.customer_id,
            party_name: o.customer_name,
            party_phone: o.customer_phone && o.customer_phone !== '00' ? o.customer_phone : '',
            shop_id: o.shop_id,
            shop_name: shopName.get(o.shop_id) || '',
            date: o.order_date.toISOString(),
            total: r2(Number(o.grand_total) - (refunds.get(o.order_id)?.amount ?? 0)),
            paid_at_start: Number(o.paid_amount),
            received_later: r2(x?.paid ?? 0),
            taken_off_by_returns: r2(x?.returns ?? 0),
            due: Number(o.due_amount),
            last_payment_at: x?.last ? x.last.toISOString() : null,
            status: STATUS[o.order_status] || 'Completed',
          }
        }),
      }
    }

    const purchases = await prisma.tbl_purchase.findMany({
      where: { paid_amount: { not: null }, ...dueWhere, ...(shopId ? { shop_id: shopId } : {}) },
      select: {
        purchase_id: true, purchase_order_number: true, shop_id: true, supplier_id: true, supplier_name: true,
        datetime: true, grand_total: true, returned_amount: true, paid_amount: true, due_amount: true, status: true,
        supplier: { select: { phone: true, company_name: true } },
      },
      orderBy: { datetime: 'desc' },
      take: 5000,
    })
    const s = await sums('purchase_id', purchases.map(p => p.purchase_id))
    const STATUS: Record<string, string> = { active: 'Active', partly_returned: 'Partly returned', returned: 'Returned', cancelled: 'Cancelled' }
    return {
      success: true, scopeLabel, canReceive,
      rows: purchases.map(p => {
        const x = s.get(p.purchase_id)
        const company = p.supplier?.company_name?.trim()
        return {
          kind: 'supplier' as const,
          id: p.purchase_id,
          number: p.purchase_order_number,
          party_id: p.supplier_id,
          party_name: company && company.toLowerCase() !== p.supplier_name.trim().toLowerCase() ? `${p.supplier_name} (${company})` : p.supplier_name,
          party_phone: p.supplier?.phone || '',
          shop_id: p.shop_id,
          shop_name: shopName.get(p.shop_id) || '',
          date: p.datetime.toISOString(),
          total: r2(Number(p.grand_total) - Number(p.returned_amount)),
          paid_at_start: Number(p.paid_amount),
          received_later: r2(x?.paid ?? 0),
          taken_off_by_returns: r2(x?.returns ?? 0),
          due: Number(p.due_amount),
          last_payment_at: x?.last ? x.last.toISOString() : null,
          status: STATUS[p.status] || p.status,
        }
      }),
    }
  } catch (err) {
    console.error('FetchDues failed:', err)
    return { success: false, message: 'Could not load dues.' }
  }
}

export type DueDetail = {
  kind: DueKind
  id: number
  party_name: string
  total: number
  paid_at_start: number | null   // null = paid in full at the time
  received_later: number
  due: number
  entries: DueEntry[]
  canReceive: boolean
}

/** One sale's / purchase's due and its payment history. Used on the invoice pages. */
export async function FetchDueDetail(kind: DueKind, id: number): Promise<DueDetail | null> {
  try {
    // Shown on the invoice pages, so anyone who can open the invoice sees its balance.
    const scope = await getShopScope()
    const allShops = scope.isSuperAdmin || scope.shopId === null
    const shopWhere = allShops ? {} : { shop_id: Number(scope.shopId) }
    const canReceive = !allShops && (await sessionHasPermission(RECEIVE, 'edit'))

    if (kind === 'customer') {
      const o = await prisma.tbl_order.findFirst({
        where: { order_id: Number(id), ...shopWhere },
        select: { order_id: true, customer_name: true, grand_total: true, paid_amount: true, due_amount: true },
      })
      if (!o) return null
      const entries = await prisma.tbl_due_payment.findMany({ where: { order_id: o.order_id }, orderBy: { paid_at: 'asc' } })
      const refunded = (await getRefundsByOrder([o.order_id])).get(o.order_id)?.amount ?? 0
      return {
        kind, id: o.order_id, party_name: o.customer_name,
        total: r2(Number(o.grand_total) - refunded),
        paid_at_start: o.paid_amount === null ? null : Number(o.paid_amount),
        received_later: r2(entries.filter(e => e.entry_type === 'payment').reduce((t, e) => t + Number(e.amount), 0)),
        due: Number(o.due_amount),
        entries: entries.map(entryOut),
        canReceive,
      }
    }
    const p = await prisma.tbl_purchase.findFirst({
      where: { purchase_id: Number(id), ...shopWhere },
      select: { purchase_id: true, supplier_name: true, grand_total: true, returned_amount: true, paid_amount: true, due_amount: true },
    })
    if (!p) return null
    const entries = await prisma.tbl_due_payment.findMany({ where: { purchase_id: p.purchase_id }, orderBy: { paid_at: 'asc' } })
    return {
      kind, id: p.purchase_id, party_name: p.supplier_name,
      total: r2(Number(p.grand_total) - Number(p.returned_amount)),
      paid_at_start: p.paid_amount === null ? null : Number(p.paid_amount),
      received_later: r2(entries.filter(e => e.entry_type === 'payment').reduce((t, e) => t + Number(e.amount), 0)),
      due: Number(p.due_amount),
      entries: entries.map(entryOut),
      canReceive,
    }
  } catch (err) {
    console.error('FetchDueDetail failed:', err)
    return null
  }
}

export type DuePaymentInput = {
  kind: DueKind
  id: number
  amount: number | string
  payment_method: string
  payment_account_id?: number | null
  reference?: string
  note?: string
}

/** Records money received from a customer, or paid to a supplier, against a due. */
export async function RecordDuePayment(input: DuePaymentInput): Promise<Result<{ due: number; payment_id: number }>> {
  try {
    if (!(await sessionHasPermission(RECEIVE, 'edit'))) return { success: false, message: 'You do not have permission to record due payments.' }
    const scope = await getShopScope()
    if (scope.isSuperAdmin || !scope.shopId) return { success: false, message: 'Head Office can only view dues.' }
    const shopId = Number(scope.shopId)
    const kind: DueKind = input.kind === 'supplier' ? 'supplier' : 'customer'
    const id = Number(input.id)
    const amount = r2(Number(input.amount))
    const method = DUE_PAYMENT_METHODS[input.payment_method] ? input.payment_method : 'cash'
    const reference = String(input.reference || '').trim().slice(0, 100) || null
    const note = String(input.note || '').trim().slice(0, 1000) || null

    let accountId: number | null = null
    let accountLabel: string | null = null
    if ((method === 'bank' || method === 'easypaisa') && input.payment_account_id) {
      const acc = await prisma.tbl_payment_account.findFirst({
        where: { account_id: Number(input.payment_account_id), shop_id: shopId, type: method, is_active: true },
      })
      if (!acc) return { success: false, message: 'The selected account is no longer available. Pick another one.' }
      accountId = acc.account_id
      accountLabel = paymentAccountLabel(acc)
    }
    const by = await userName()

    const out = await prisma.$transaction(async (tx) => {
      // Lock the row so two people can't both take the same due.
      const locked: any[] = kind === 'customer'
        ? await tx.$queryRaw`SELECT order_id AS id, due_amount, customer_name AS party FROM tbl_order WHERE order_id = ${id} AND shop_id = ${shopId} FOR UPDATE`
        : await tx.$queryRaw`SELECT purchase_id AS id, due_amount, supplier_name AS party FROM tbl_purchase WHERE purchase_id = ${id} AND shop_id = ${shopId} FOR UPDATE`
      if (!locked.length) throw new Error(kind === 'customer' ? 'Sale not found in your franchise.' : 'Purchase not found in your franchise.')
      const due = Number(locked[0].due_amount)
      if (due <= 0) throw new Error('Nothing is due on this one any more.')
      const bad = checkDuePayment(amount, due)
      if (bad) throw new Error(bad)

      const row = await tx.tbl_due_payment.create({
        data: {
          shop_id: shopId, kind,
          order_id: kind === 'customer' ? id : null,
          purchase_id: kind === 'supplier' ? id : null,
          party_name: String(locked[0].party || ''),
          entry_type: 'payment', amount, payment_method: method,
          payment_account_id: accountId, payment_account_label: accountLabel,
          reference, note, created_by: by,
        },
      })
      const { after } = kind === 'customer' ? await recalcOrderDue(id, tx) : await recalcPurchaseDue(id, tx)
      return { payment_id: row.payment_id, due: after, party: String(locked[0].party || '') }
    })

    await logActivity({
      action: kind === 'customer' ? 'due.receive' : 'due.pay',
      entityType: kind === 'customer' ? 'order' : 'purchase',
      entityId: id,
      description: kind === 'customer'
        ? `Received ${amount.toFixed(2)} (${DUE_PAYMENT_METHODS[method]}) from ${out.party} against sale #${id} — due now ${out.due.toFixed(2)}`
        : `Paid ${amount.toFixed(2)} (${DUE_PAYMENT_METHODS[method]}) to ${out.party} against purchase #${id} — due now ${out.due.toFixed(2)}`,
      shopIdOverride: shopId,
    })
    return { success: true, due: out.due, payment_id: out.payment_id }
  } catch (err: any) {
    console.error('RecordDuePayment failed:', err)
    const msg = String(err?.message || '')
    if (/not found|Nothing is due|more than the balance|Enter the amount/.test(msg)) return { success: false, message: msg }
    return { success: false, message: toFriendlyError(err) }
  }
}
