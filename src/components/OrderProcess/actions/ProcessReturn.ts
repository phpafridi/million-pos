'use server'

import { prisma } from '@/lib/prisma'
import { logActivity } from '@/lib/auditLog'
import { getShopScope, scopeWhere } from '@/lib/getShopScope'
import { paidShare } from '@/lib/refundMath'
import { recalcOrderDue } from '@/lib/dueBalance'

export type ReturnItem = {
  product_id: number
  product_name: string
  product_code: string
  qty: number
  unit_price: number
}

export type ExchangeItem = {
  product_id: number
  product_name: string
  product_code: string
  qty: number
  unit_price: number
}

export type ReturnPayload = {
  order_id: number
  return_type: 'payment' | 'exchange'
  // Only meaningful when return_type = 'payment'. How the money actually
  // went back to the customer — distinct from an exchange, where no cash
  // moves at all.
  refund_method?: 'cash' | 'card' | 'bank_transfer' | 'easypaisa' | 'jazzcash' | 'store_credit'
  returned_items: ReturnItem[]
  exchange_items?: ExchangeItem[]
  // Exchange only: discount (Rs) on the replacement items
  exchange_discount?: number
  note?: string
  processed_by: string
}

export async function ProcessReturn(payload: ReturnPayload) {
  try {
    const { order_id, return_type, refund_method, returned_items, exchange_items, note, processed_by } = payload

    if (!returned_items || returned_items.length === 0) {
      throw new Error('No return items specified')
    }

    const rawDiscount = Number(payload.exchange_discount ?? 0)
    if (!Number.isFinite(rawDiscount) || rawDiscount < 0) throw new Error('Enter a valid discount')
    const exchangeDiscount = return_type === 'exchange' ? Math.round(rawDiscount * 100) / 100 : 0

    // The return always belongs to the same shop as the original order —
    // stock gets restored/deducted there, not wherever the current user
    // happens to be scoped to (relevant for a CEO processing a return
    // on behalf of a franchise).
    const order = await prisma.tbl_order.findUnique({
      where: { order_id },
      select: { shop_id: true, grand_total: true, sub_total: true, customer_name: true },
    })
    if (!order) throw new Error('Original order not found')
    const shopId = order.shop_id

    // A discounted sale: the customer paid only this share of the item prices.
    // Refunds already pay back that share; an exchange is valued the same way,
    // so a 4000 coat sold with 300 off counts as 3700 when it comes back.
    const share = paidShare(Number(order.grand_total), Number(order.sub_total))
    const paidPrice = (unitPrice: number) => Math.round(unitPrice * share * 100) / 100

    if (return_type === 'exchange') {
      if (!exchange_items || exchange_items.length === 0) {
        throw new Error('Exchange items are required for exchange return type')
      }
      const returnTotal   = returned_items.reduce((s, i) => s + i.qty * paidPrice(i.unit_price), 0)
      const exchangeTotal = exchange_items.reduce((s, i) => s + i.qty * i.unit_price, 0)
      if (exchangeDiscount > exchangeTotal) {
        throw new Error('The discount is more than the exchange items are worth')
      }
      const exchangeNet = exchangeTotal - exchangeDiscount
      if (Math.abs(returnTotal - exchangeNet) > returnTotal * 0.05 + 1) {
        throw new Error(
          `Exchange value mismatch: returned ${returnTotal.toFixed(2)}${share < 1 ? ' (as paid, after the sale discount)' : ''} vs exchange ${exchangeNet.toFixed(2)}${exchangeDiscount ? ` after ${exchangeDiscount.toFixed(2)} discount` : ''}`
        )
      }
    }

    const scope = await getShopScope()
    if (!scope.isSuperAdmin && scope.shopId !== shopId) {
      throw new Error('This order does not belong to your franchise')
    }

    // ── Fetch all inventories upfront ────────────────────────────────────────
    const allProductIds = [
      ...returned_items.map(i => i.product_id),
      ...(exchange_items?.map(i => i.product_id) ?? []),
    ]
    const inventories = await prisma.tbl_inventory.findMany({
      where: { product_id: { in: allProductIds }, shop_id: shopId },
    })
    const invMap = new Map(inventories.map(i => [i.product_id, i]))

    // ── 1. Create return header ──────────────────────────────────────────────
    const returnNo = Math.floor(Date.now() / 1000)
    const returnRecord = await prisma.tbl_return.create({
      data: {
        shop_id: shopId,
        return_no: returnNo,
        order_id,
        return_type,
        refund_method: return_type === 'payment' ? (refund_method || 'cash') : null,
        exchange_discount: exchangeDiscount,
        note: note || '',
        processed_by,
      },
    })

    // ── 2. Insert returned items + restore inventory ─────────────────────────
    // Refunds keep the list price here (the paid share is applied when they
    // are read). Exchanges store what the customer actually paid, so every
    // report's exchange difference (given − discount − returned) is right.
    for (const listed of returned_items) {
      const item = return_type === 'exchange' ? { ...listed, unit_price: paidPrice(listed.unit_price) } : listed
      await prisma.$executeRaw`
        INSERT INTO tbl_return_item (
          return_id, product_id, product_name, product_code,
          qty, unit_price, sub_total, item_type
        ) VALUES (
          ${returnRecord.return_id}, ${item.product_id},
          ${item.product_name}, ${item.product_code},
          CAST(${item.qty} AS DECIMAL(10,1)),
          CAST(${item.unit_price} AS DECIMAL(10,2)),
          CAST(${item.qty * item.unit_price} AS DECIMAL(10,2)),
          'returned'
        )
      `
      const inv = invMap.get(item.product_id)
      if (inv) {
        const newQty = Number(inv.product_quantity) + Number(item.qty)
        await prisma.$executeRaw`
          UPDATE tbl_inventory
          SET product_quantity = CAST(${newQty} AS DECIMAL(10,1))
          WHERE inventory_id = ${inv.inventory_id}
        `
        // Update local map so subsequent items use fresh qty
        invMap.set(item.product_id, { ...inv, product_quantity: newQty as any })
      }
    }

    if (return_type === 'payment') {
      // ── 3a. Payment return: void order + invoice ─────────────────────────
      await prisma.$executeRaw`UPDATE tbl_order SET order_status = 3 WHERE order_id = ${order_id}`
      await prisma.$executeRaw`UPDATE tbl_invoice SET invoice_no = NULL WHERE order_id = ${order_id}`

    } else if (return_type === 'exchange' && exchange_items) {
      // ── 3b. Exchange: insert exchange items + deduct inventory ────────────
      for (const exItem of exchange_items) {
        await prisma.$executeRaw`
          INSERT INTO tbl_return_item (
            return_id, product_id, product_name, product_code,
            qty, unit_price, sub_total, item_type
          ) VALUES (
            ${returnRecord.return_id}, ${exItem.product_id},
            ${exItem.product_name}, ${exItem.product_code},
            CAST(${exItem.qty} AS DECIMAL(10,1)),
            CAST(${exItem.unit_price} AS DECIMAL(10,2)),
            CAST(${exItem.qty * exItem.unit_price} AS DECIMAL(10,2)),
            'exchange'
          )
        `
        const inv = invMap.get(exItem.product_id)
        if (inv) {
          const newQty = Number(inv.product_quantity) - Number(exItem.qty)
          await prisma.$executeRaw`
            UPDATE tbl_inventory
            SET product_quantity = CAST(${newQty} AS DECIMAL(10,1))
            WHERE inventory_id = ${inv.inventory_id}
          `
          invMap.set(exItem.product_id, { ...inv, product_quantity: newQty as any })
        }
      }
      await prisma.$executeRaw`UPDATE tbl_order SET order_status = 4 WHERE order_id = ${order_id}`
    }

    const totalReturned = returned_items.reduce((s, i) => s + i.qty * i.unit_price, 0)

    // A refund on a sale that still has a due comes off the due first; only
    // the rest is handed back. Logged so the due's history explains the drop.
    let offDue = 0
    if (return_type === 'payment') {
      const { before, after } = await recalcOrderDue(order_id)
      offDue = Math.round((before - after) * 100) / 100
      if (offDue > 0.004) {
        await prisma.tbl_due_payment.create({
          data: {
            shop_id: shopId, kind: 'customer', order_id, party_name: order.customer_name,
            entry_type: 'return', amount: offDue, payment_method: 'return',
            reference: `RET-${returnRecord.return_no}`, note: 'Refunded items taken off the balance due',
            created_by: processed_by || 'Staff',
          },
        })
      }
    }
    const refundValue = Math.round(returned_items.reduce((s, i) => s + i.qty * paidPrice(i.unit_price), 0) * 100) / 100
    const cashBack = Math.max(0, Math.round((refundValue - offDue) * 100) / 100)
    await logActivity({
      action: return_type === 'payment' ? 'refund.process' : 'exchange.process',
      entityType: 'return',
      entityId: returnRecord.return_id,
      description: return_type === 'payment'
        ? `Refund #${returnRecord.return_no} for order #${order_id} — ${returned_items.length} item(s), ${totalReturned.toFixed(2)} refunded via ${refund_method || 'cash'}${offDue > 0 ? ` (${offDue.toFixed(2)} taken off the due, ${cashBack.toFixed(2)} handed back)` : ''}`
        : `Exchange #${returnRecord.return_no} for order #${order_id} — ${returned_items.length} returned, ${exchange_items?.length ?? 0} exchanged`,
      shopIdOverride: shopId,
    })

    return {
      success:   true,
      return_id: returnRecord.return_id,
      return_no: returnRecord.return_no,
      due_reduced: offDue,
      cash_back: return_type === 'payment' ? cashBack : 0,
      message: return_type === 'payment'
        ? (offDue > 0
            ? `Refund done. ${offDue.toFixed(2)} taken off the customer's due${cashBack > 0 ? `, give back ${cashBack.toFixed(2)}` : ' — nothing to hand back'}. Stock restored.`
            : 'Payment return processed successfully. Stock restored.')
        : 'Exchange processed successfully. Stock updated.',
    }
  } catch (err: any) {
    console.error('❌ ProcessReturn error:', err)
    return { success: false, message: err.message || 'Failed to process return' }
  }
}

export async function FetchReturnByOrder(order_id: number) {
  try {
    const scope = await getShopScope()
    const returns = await prisma.tbl_return.findMany({
      where:   { order_id, order: scopeWhere(scope) },
      include: {
        items: {
          include: {
            product: {
              select: {
                attributes: { select: { attribute_name: true, attribute_value: true } },
              },
            },
          },
        },
      },
      orderBy: { return_date: 'desc' },
    })
    return returns.map(r => ({
      ...r,
      return_date: r.return_date.toISOString(),
      exchange_discount: Number(r.exchange_discount ?? 0),
      items: r.items.map(item => ({
        ...item,
        qty:        Number(item.qty),
        unit_price: Number(item.unit_price),
        sub_total:  Number(item.sub_total),
        attributes: item.product?.attributes || [],
      })),
    }))
  } catch { return [] }
}

export async function FetchAllReturns() {
  try {
    const scope = await getShopScope()
    const returns = await prisma.tbl_return.findMany({
      where: scopeWhere(scope),
      include: {
        order: { select: { order_id: true, order_no: true, customer_name: true, grand_total: true } },
        items: {
          include: {
            product: {
              select: {
                attributes: { select: { attribute_name: true, attribute_value: true } },
              },
            },
          },
        },
      },
      orderBy: { return_date: 'desc' },
    })
    return returns.map(r => ({
      ...r,
      return_date: r.return_date.toISOString(),
      exchange_discount: Number(r.exchange_discount ?? 0),
      order: { ...r.order, grand_total: Number(r.order.grand_total) },
      items: r.items.map(item => ({
        ...item,
        qty:        Number(item.qty),
        unit_price: Number(item.unit_price),
        sub_total:  Number(item.sub_total),
        attributes: item.product?.attributes || [],
      })),
    }))
  } catch { return [] }
}
