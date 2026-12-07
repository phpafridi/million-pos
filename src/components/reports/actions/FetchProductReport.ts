'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/getShopScope'
import { paidShare } from '@/lib/refundMath'

export type MovementType = 'purchase' | 'sale' | 'refund' | 'exchange_in' | 'exchange_out' | 'damage' | 'arrived_damaged' | 'transfer_out' | 'returned_to_supplier'

export type Movement = {
  date: string
  type: MovementType
  reference: string
  link?: string
  party: string
  detail?: string    // what happened, in words (e.g. what an exchange was swapped for)
  qty: number        // + into stock, − out of stock
  price: number
  shopName: string
  balance?: number
}

export type ProductReport = {
  product: {
    product_id: number
    product_code: string
    product_name: string
    barcode: string
    sku: string | null
    category: string
    unit: string
    packet_size: number
    tax: string
    image: string | null
    attributes: { name: string; value: string }[]
    buying_price: number | null
    selling_price: number | null
  }
  scopeLabel: string
  stock: {
    opening: number
    purchased: number
    arrivedDamaged: number
    sold: number
    refundedIn: number
    exchangedIn: number
    exchangedOut: number
    damaged: number
    transferredOut: number
    returnedToSupplier: number // taken out of stock and sent back to the supplier
    closing: number
    currentNow: number
  }
  money: {
    salesValue: number
    refundValue: number
    purchaseCost: number // net of goods returned to the supplier
    profit: number
  }
  movements: Movement[]
}

export type ReportShop = { shop_id: number; shop_name: string }

const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100

/** Franchises Head Office can filter the product report by (selling shops and warehouses, not Head Office itself). */
export async function FetchReportShops(): Promise<ReportShop[]> {
  const scope = await getShopScope()
  if (!scope.isSuperAdmin) return []
  return prisma.tbl_shop.findMany({
    where: { is_head_office: false },
    select: { shop_id: true, shop_name: true },
    orderBy: { shop_name: 'asc' },
  })
}

/**
 * Everything about one product over a date range: details, stock movement
 * (opening → purchased / sold / returned / damaged / transferred → closing),
 * money, and a dated movement list with a running balance.
 *
 * Opening and closing stock are worked out backwards from today's stock by
 * undoing every recorded movement since then — the database keeps only the
 * current quantity, not daily snapshots.
 */
export async function FetchProductReport(
  productId: number, startDate: string, endDate: string, shopIdFilter?: number | null,
): Promise<{ success: true; report: ProductReport } | { success: false; message: string }> {
  try {
    const scope = await getShopScope()
    // Franchise → only its own shop. Head Office → one franchise or all.
    const shopId: number | null = scope.isSuperAdmin ? (shopIdFilter || null) : (scope.shopId ?? null)
    if (!scope.isSuperAdmin && !shopId) return { success: false, message: 'Your account is not linked to a shop.' }

    const start = new Date(startDate); start.setHours(0, 0, 0, 0)
    const end = new Date(endDate); end.setHours(23, 59, 59, 999)
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return { success: false, message: 'Choose a valid date range.' }

    const product = await prisma.tbl_product.findFirst({
      where: {
        product_id: productId,
        // a franchise may only see shared products or its own
        ...(scope.isSuperAdmin ? {} : { OR: [{ shop_id: null }, { shop_id: shopId! }] }),
      },
      include: {
        category: { select: { category_name: true } },
        tax: { select: { tax_title: true, tax_rate: true, tax_type: true } },
        attributes: { select: { attribute_name: true, attribute_value: true } },
        images: { select: { image_path: true }, take: 1 },
        prices: { select: { shop_id: true, buying_price: true, selling_price: true } },
      },
    })
    if (!product) return { success: false, message: 'Product not found.' }

    const shops = await prisma.tbl_shop.findMany({ select: { shop_id: true, shop_name: true } })
    const shopName = new Map(shops.map(s => [s.shop_id, s.shop_name]))
    const inShop = (sid: number) => shopId === null || sid === shopId

    // ── every recorded stock movement for this product (all time — needed to
    //    roll today's stock back to the start/end of the range) ──────────────
    const moves: (Movement & { at: Date; costEach?: number; returnedValue?: number })[] = []

    const purchases = await prisma.tbl_purchase_product.findMany({
      where: { product_id: productId, purchase: shopId ? { shop_id: shopId } : {} },
      include: { purchase: { select: { purchase_id: true, shop_id: true, purchase_order_number: true, supplier_name: true, datetime: true } } },
    })
    for (const p of purchases) {
      moves.push({
        at: p.purchase.datetime, date: '', type: 'purchase', qty: Number(p.qty), price: Number(p.unit_price),
        reference: p.purchase.purchase_order_number, link: `/dashboard/manage-purchase/invoice/${p.purchase.purchase_id}`,
        party: p.purchase.supplier_name, shopName: shopName.get(p.purchase.shop_id) || '',
        detail: `Bought ${Number(p.qty)} × ${Number(p.unit_price).toFixed(2)} from ${p.purchase.supplier_name || 'supplier'}`,
      })
    }

    // Sales: every order except cancelled ones (stock leaves at the sale;
    // a cancel puts it straight back, so a cancelled order nets to zero).
    const sales = await prisma.tbl_order_details.findMany({
      where: { product_id: productId, order: { order_status: { not: 1 }, ...(shopId ? { shop_id: shopId } : {}) } },
      include: { order: { select: { order_id: true, order_number: true, order_no: true, shop_id: true, order_date: true, customer_name: true, invoices: { select: { invoice_number: true } } } } },
    })
    for (const s of sales) {
      moves.push({
        at: s.order.order_date, date: '', type: 'sale', qty: -Number(s.product_quantity), price: Number(s.selling_price),
        costEach: Number(s.buying_price),
        reference: s.order.invoices[0]?.invoice_number || s.order.order_number || String(s.order.order_no),
        link: `/dashboard/order-process/invoice/${s.order.order_id}?isOrder=true`,
        party: s.order.customer_name || 'walkin', shopName: shopName.get(s.order.shop_id) || '',
        detail: `Sold ${Number(s.product_quantity)} × ${Number(s.selling_price).toFixed(2)}${s.order.order_number ? ` · order ${s.order.order_number}` : ''}`,
      })
    }

    // Returns: items brought back go into stock; items handed out in an exchange leave it.
    const retItems = await prisma.tbl_return_item.findMany({
      where: { product_id: productId, return_record: shopId ? { shop_id: shopId } : {} },
      include: { return_record: { select: {
        return_no: true, return_type: true, refund_method: true, return_date: true, shop_id: true, order_id: true, exchange_discount: true,
        order: { select: { grand_total: true, sub_total: true, customer_name: true, order_number: true, order_no: true, invoices: { select: { invoice_number: true } } } },
        items: { select: { return_item_id: true, product_name: true, product_code: true, qty: true, sub_total: true, item_type: true } },
      } } },
    })
    const fmtItems = (list: { product_name: string; product_code: string | null; qty: any; sub_total: any }[]) =>
      list.map(i => `${i.product_name}${i.product_code ? ` (${i.product_code})` : ''} × ${Number(i.qty)} = ${Number(i.sub_total).toFixed(2)}`).join(', ')
    for (const it of retItems) {
      const r = it.return_record
      const back = it.item_type === 'returned'
      const type: MovementType = back ? (r.return_type === 'payment' ? 'refund' : 'exchange_in') : 'exchange_out'
      const share = r.return_type === 'payment' ? paidShare(Number(r.order.grand_total), Number(r.order.sub_total)) : 1
      moves.push({
        at: r.return_date, date: '', type, qty: back ? Number(it.qty) : -Number(it.qty), price: r2(Number(it.unit_price) * share),
        reference: `RET-${r.return_no}`, link: `/dashboard/order-process/invoice/${r.order_id}?isOrder=true`,
        party: r.return_type === 'payment' ? `refund · ${r.refund_method || 'cash'}` : (r.order.customer_name || ''),
        shopName: shopName.get(r.shop_id) || '',
        detail: (() => {
          const inv = r.order.invoices[0]?.invoice_number || r.order.order_number || String(r.order.order_no)
          if (r.return_type === 'payment') {
            const paid = r2(Number(it.sub_total) * share)
            return `Refunded ${paid.toFixed(2)} (${r.refund_method || 'cash'}) on sale ${inv}` +
              (share < 1 ? ` · price ${Number(it.sub_total).toFixed(2)} − sale discount ${(Number(it.sub_total) - paid).toFixed(2)}` : '')
          }
          const returned = r.items.filter(i => i.item_type === 'returned')
          const given = r.items.filter(i => i.item_type === 'exchange')
          const tot = (l: typeof given) => l.reduce((s, i) => s + Number(i.sub_total), 0)
          const disc = Number(r.exchange_discount ?? 0)
          const diff = r2(tot(given) - disc - tot(returned))
          const money = `${disc > 0 ? ` · exchange discount ${disc.toFixed(2)}` : ''} · difference ${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`
          return back
            ? `Customer returned this on sale ${inv} and took instead: ${fmtItems(given) || '—'}${money}`
            : `Given to customer on sale ${inv} in exchange for: ${fmtItems(returned) || '—'}${money}`
        })(),
      })
    }

    // Damage log. decrease = 1 → taken out of stock. Rows written by a purchase
    // for goods that arrived broken never entered stock, but the purchase line
    // counts the full quantity, so they're subtracted here to balance it.
    const damages = await prisma.tbl_damage_product.findMany({
      where: { product_id: productId, ...(shopId ? { shop_id: shopId } : {}) },
    })
    for (const d of damages) {
      const at = new Date(d.date)
      if (isNaN(at.getTime())) continue
      const arrived = Number(d.decrease) !== 1 && /^Arrived damaged from supplier/i.test(d.note || '')
      if (Number(d.decrease) !== 1 && !arrived) continue // logged only, stock untouched
      moves.push({
        at, date: '', type: arrived ? 'arrived_damaged' : 'damage', qty: -Number(d.qty), price: 0,
        reference: arrived ? 'Arrived damaged' : 'Damage', party: (d.note || '').slice(0, 80), shopName: shopName.get(d.shop_id) || '',
      })
    }

    // Goods sent back to a supplier (a return, or a cancelled purchase). Only
    // what came out of stock moves the balance; damaged goods that were already
    // off the shelf are listed with qty 0 so the history still shows them.
    const supplierReturns = await prisma.tbl_purchase_return_item.findMany({
      where: { product_id: productId, return_record: shopId ? { shop_id: shopId } : {} },
      include: { return_record: { select: { return_number: true, return_type: true, return_date: true, shop_id: true, supplier_name: true, reason: true, purchase_id: true, purchase: { select: { purchase_order_number: true } } } } },
    })
    for (const r of supplierReturns) {
      const q = Number(r.qty)
      moves.push({
        at: r.return_record.return_date, date: '', type: 'returned_to_supplier', qty: r.from_stock ? -q : 0, price: Number(r.unit_price),
        reference: r.return_record.return_number, link: `/dashboard/manage-purchase/invoice/${r.return_record.purchase_id}`,
        party: r.return_record.supplier_name, shopName: shopName.get(r.return_record.shop_id) || '',
        detail: `${r.return_record.return_type === 'cancel' ? 'Purchase cancelled' : 'Returned'}: ${q} × ${Number(r.unit_price).toFixed(2)} back to ${r.return_record.supplier_name} on ${r.return_record.purchase.purchase_order_number} · ${r.return_record.reason}` +
          (r.from_stock ? '' : ' · damaged goods, already out of stock'),
        returnedValue: Number(r.sub_total),
      })
    }

    // Transfers out: stock leaves the sender when sent (a cancel restores it).
    const transfers = await prisma.tbl_stock_transfer_item.findMany({
      where: { product_id: productId, transfer: { status: { not: 'cancelled' }, ...(shopId ? { from_shop_id: shopId } : {}) } },
      include: { transfer: { select: { transfer_number: true, from_shop_id: true, to_shop_id: true, sent_date: true } } },
    })
    for (const t of transfers) {
      moves.push({
        at: t.transfer.sent_date, date: '', type: 'transfer_out', qty: -Number(t.quantity), price: Number(t.unit_price),
        reference: t.transfer.transfer_number, party: `to ${shopName.get(t.transfer.to_shop_id) || ''}`,
        shopName: shopName.get(t.transfer.from_shop_id) || '',
      })
    }

    moves.sort((a, b) => a.at.getTime() - b.at.getTime())

    // ── stock now, then roll back ───────────────────────────────────────────
    const inv = await prisma.tbl_inventory.findMany({
      where: { product_id: productId, ...(shopId ? { shop_id: shopId } : {}) },
      select: { product_quantity: true, shop_id: true },
    })
    const currentNow = r1(inv.filter(i => inShop(i.shop_id)).reduce((s, i) => s + Number(i.product_quantity), 0))
    const netAfter = (t: Date) => moves.filter(m => m.at > t).reduce((s, m) => s + m.qty, 0)
    const opening = r1(currentNow - netAfter(new Date(start.getTime() - 1)))
    const closing = r1(currentNow - netAfter(end))

    const inRange = moves.filter(m => m.at >= start && m.at <= end)
    const sum = (t: MovementType) => r1(inRange.filter(m => m.type === t).reduce((s, m) => s + Math.abs(m.qty), 0))

    // running balance through the range
    let bal = opening
    const movements: Movement[] = inRange.map(m => {
      bal = r1(bal + m.qty)
      return { date: m.at.toISOString(), type: m.type, reference: m.reference, link: m.link, party: m.party, detail: m.detail, qty: r1(m.qty), price: m.price, shopName: m.shopName, balance: bal }
    })

    // ── money ───────────────────────────────────────────────────────────────
    const salesIn = inRange.filter(m => m.type === 'sale')
    const salesValue = r2(salesIn.reduce((s, m) => s + Math.abs(m.qty) * m.price, 0))
    const saleMargin = salesIn.reduce((s, m) => s + Math.abs(m.qty) * (m.price - (m.costEach ?? 0)), 0)
    const avgCost = (() => {
      const all = moves.filter(m => m.type === 'sale' && m.costEach != null)
      const q = all.reduce((s, m) => s + Math.abs(m.qty), 0)
      return q > 0 ? all.reduce((s, m) => s + Math.abs(m.qty) * (m.costEach ?? 0), 0) / q : 0
    })()
    const refunds = inRange.filter(m => m.type === 'refund')
    const refundValue = r2(refunds.reduce((s, m) => s + m.qty * m.price, 0))
    const refundMargin = refunds.reduce((s, m) => s + m.qty * (m.price - avgCost), 0)
    const purchaseCost = r2(
      inRange.filter(m => m.type === 'purchase').reduce((s, m) => s + m.qty * m.price, 0)
      - inRange.filter(m => m.type === 'returned_to_supplier').reduce((s, m) => s + (m.returnedValue ?? 0), 0))

    const price = shopId
      ? product.prices.find(p => p.shop_id === shopId)
      : product.prices[0]

    return {
      success: true,
      report: {
        product: {
          product_id: product.product_id,
          product_code: product.product_code,
          product_name: product.product_name,
          barcode: product.barcode,
          sku: product.sku,
          category: product.category?.category_name || 'Uncategorized',
          unit: product.measurement_units,
          packet_size: Number(product.packet_size || 0),
          tax: product.tax ? `${product.tax.tax_title}${Number(product.tax.tax_rate) ? ` (${Number(product.tax.tax_rate)}${product.tax.tax_type === 1 ? '%' : ''})` : ''}` : '—',
          image: product.images[0]?.image_path || null,
          attributes: product.attributes.map(a => ({ name: a.attribute_name, value: a.attribute_value })),
          buying_price: price ? Number(price.buying_price) : null,
          selling_price: price ? Number(price.selling_price) : null,
        },
        scopeLabel: shopId ? (shopName.get(shopId) || '') : 'All franchises',
        stock: {
          opening,
          purchased: sum('purchase'),
          arrivedDamaged: sum('arrived_damaged'),
          sold: sum('sale'),
          refundedIn: sum('refund'),
          exchangedIn: sum('exchange_in'),
          exchangedOut: sum('exchange_out'),
          damaged: sum('damage'),
          transferredOut: sum('transfer_out'),
          returnedToSupplier: sum('returned_to_supplier'),
          closing,
          currentNow,
        },
        money: { salesValue, refundValue, purchaseCost, profit: r2(saleMargin - refundMargin) },
        movements,
      },
    }
  } catch (err) {
    console.error('FetchProductReport error:', err)
    return { success: false, message: 'Could not build the report. Try again.' }
  }
}

const MAX_REPORT_PRODUCTS = 200 // not exported: a "use server" file may only export async functions

/** Same report for several products at once (one row each in the summary). */
export async function FetchProductsReport(
  productIds: number[], startDate: string, endDate: string, shopIdFilter?: number | null,
): Promise<{ success: true; reports: ProductReport[]; skipped: number } | { success: false; message: string }> {
  const ids = Array.from(new Set(productIds.filter(n => Number.isInteger(n) && n > 0)))
  if (ids.length === 0) return { success: false, message: 'Choose at least one product.' }
  if (ids.length > MAX_REPORT_PRODUCTS) return { success: false, message: `Choose at most ${MAX_REPORT_PRODUCTS} products at a time.` }
  const reports: ProductReport[] = []
  let skipped = 0
  // a few at a time so a big category doesn't flood the database pool
  for (let i = 0; i < ids.length; i += 5) {
    const batch = await Promise.all(ids.slice(i, i + 5).map(id => FetchProductReport(id, startDate, endDate, shopIdFilter)))
    for (const res of batch) {
      if (res.success) reports.push(res.report)
      else if (res.message === 'Product not found.') skipped++
      else return res
    }
  }
  return { success: true, reports, skipped }
}
