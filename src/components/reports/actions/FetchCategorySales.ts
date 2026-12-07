'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/getShopScope'
import { getRefundsByOrder } from '@/lib/orderRefunds'

/** One sale of a product: which invoice, how many, for how much. */
export type ItemInvoice = {
  invoice: string      // invoice number, e.g. MLN-2-INV-0012
  order_id: number     // for the link to the invoice page
  qty: number
  amount: number       // after its share of the discount
  exchange?: boolean   // given to the customer in an exchange on this invoice
}

/** One product's sales over the period (all amounts excl. tax, after discounts, refunds and exchanges). */
export type ItemSale = {
  product_id: number
  code: string
  name: string
  barcode: string
  category: string
  qty: number          // units that stayed sold (refunds and exchange returns taken off, exchange items added)
  sales: number        // money from those units: price − share of the order discount
  cost: number         // buying cost of those units
  profit: number       // sales − cost
  invoices: number     // invoices this product appears on
  refundedQty: number  // units refunded (already taken off qty)
  exchangedBack: number // units customers swapped away (already taken off qty)
  exchangedOut: number  // units given in exchanges (already added to qty)
  bought: number       // units purchased in the date range (net of returns to the supplier)
  boughtValue: number  // what those purchases cost (net of returns to the supplier)
  stockNow: number     // units in stock right now
  sales_list: ItemInvoice[] // the invoices it was sold on
}

export type CategorySalesResult =
  | { success: true; items: ItemSale[]; scopeLabel: string; invoiceCount: number; tax: number }
  | { success: false; message: string }

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Sales per product (and so per category) for the same invoices the Sales
 * report counts: confirmed, exchanged and partly refunded orders in the range.
 *
 * Per line: refunded units come off, the order discount is spread over the
 * lines by value. Exchanges move the sale to what the customer took: the
 * returned item comes off, the new item is added at its price minus its share
 * of the exchange discount. So the category / item totals add up to the Sales
 * report's sales (excl. tax).
 */
export async function FetchCategorySales(startDate: string, endDate: string, shopIdFilter?: number | null): Promise<CategorySalesResult> {
  try {
    if (!startDate || !endDate) return { success: false, message: 'Choose a start and end date.' }
    const start = new Date(startDate); start.setHours(0, 0, 0, 0)
    const end = new Date(endDate); end.setHours(23, 59, 59, 999)
    if (start > end) return { success: false, message: 'Start date is after end date.' }

    const scope = await getShopScope()
    const allShops = scope.isSuperAdmin || scope.shopId === null
    // Head Office can look at one franchise; a franchise only ever sees itself.
    const shopId: number | null = allShops ? (shopIdFilter ? Number(shopIdFilter) : null) : Number(scope.shopId)

    let scopeLabel = 'All franchises'
    if (shopId) {
      const shop = await prisma.tbl_shop.findUnique({ where: { shop_id: shopId }, select: { shop_name: true } })
      scopeLabel = shop?.shop_name || 'Franchise'
    }

    const invoices = await prisma.tbl_invoice.findMany({
      where: {
        invoice_date: { gte: start, lte: end },
        order: {
          ...(shopId ? { shop_id: shopId } : {}),
          OR: [{ order_status: { in: [2, 4] } }, { order_status: 3 }],
        },
        OR: [{ invoice_no: { not: null } }, { order: { order_status: 3 } }],
      },
      select: {
        invoice_id: true,
        invoice_number: true,
        order: {
          select: {
            order_id: true, shop_id: true, order_status: true, grand_total: true, discount_amount: true,
            details: { select: { product_id: true, buying_price: true, selling_price: true, product_quantity: true, product_tax: true } },
          },
        },
      },
    })
    // Purchases in the same date range (products bought but not sold show up too).
    const purchased = await prisma.tbl_purchase_product.findMany({
      where: { purchase: { datetime: { gte: start, lte: end }, ...(shopId ? { shop_id: shopId } : {}) } },
      select: { purchase_product_id: true, product_id: true, qty: true, unit_price: true },
    })
    // ...minus what of those purchases went back to the supplier (returns / cancels)
    const sentBack = purchased.length === 0 ? [] : await prisma.tbl_purchase_return_item.groupBy({
      by: ['purchase_product_id'],
      where: { purchase_product_id: { in: purchased.map(p => p.purchase_product_id) } },
      _sum: { qty: true, sub_total: true },
    })
    const sentBackBy = new Map(sentBack.map(s => [s.purchase_product_id, { qty: Number(s._sum.qty ?? 0), value: Number(s._sum.sub_total ?? 0) }]))

    const orderIds = invoices.map(i => i.order.order_id)
    const refunds = await getRefundsByOrder(orderIds)

    // Exchanges on these orders, item by item.
    const exchanges = await prisma.tbl_return.findMany({
      where: { order_id: { in: orderIds }, return_type: 'exchange' },
      select: { order_id: true, shop_id: true, exchange_discount: true, items: { select: { product_id: true, qty: true, sub_total: true, item_type: true } } },
    })

    type Acc = { qty: number; sales: number; cost: number; invoices: Set<number>; refundedQty: number; exchangedBack: number; exchangedOut: number; list: ItemInvoice[] }
    const acc = new Map<number, Acc>()
    const get = (pid: number) => {
      let a = acc.get(pid)
      if (!a) { a = { qty: 0, sales: 0, cost: 0, invoices: new Set(), refundedQty: 0, exchangedBack: 0, exchangedOut: 0, list: [] }; acc.set(pid, a) }
      return a
    }

    let taxTotal = 0
    let counted = 0
    const buyingInOrder = new Map<string, number>() // `${order}:${product}` → buying price on that sale
    const countedOrders = new Set<number>()
    const invoiceOf = new Map<number, string>() // order → invoice number

    for (const inv of invoices) {
      const o = inv.order
      const refund = refunds.get(o.order_id)
      const refunded = refund?.amount ?? 0
      const gross = Number(o.grand_total) || 0
      // Same rule as the Sales report: a fully refunded order counts as nothing.
      if (o.order_status === 3 && (refunded <= 0 || gross - refunded <= 0.005)) continue
      counted++
      countedOrders.add(o.order_id)
      const invNo = inv.invoice_number || `INV-${inv.invoice_id}`
      invoiceOf.set(o.order_id, invNo)

      // take refunded units off the lines, in order
      const left = new Map(refund?.qtyByProduct ?? [])
      const kept = o.details.map(d => {
        const qty = Number(d.product_quantity) || 0
        const back = Math.min(qty, left.get(d.product_id) ?? 0)
        if (back > 0) left.set(d.product_id, (left.get(d.product_id) ?? 0) - back)
        const price = Number(d.selling_price) || 0
        const buy = Number(d.buying_price) || 0
        buyingInOrder.set(`${o.order_id}:${d.product_id}`, buy)
        taxTotal += qty > 0 ? (Number(d.product_tax) || 0) * ((qty - back) / qty) : 0
        return { pid: d.product_id, qty, keep: qty - back, back, price, buy }
      })
      const grossSelling = kept.reduce((s, l) => s + l.price * l.qty, 0)
      const keptSelling = kept.reduce((s, l) => s + l.price * l.keep, 0)
      const discountFull = Number(o.discount_amount) || 0
      const discount = grossSelling > 0 ? discountFull * (keptSelling / grossSelling) : discountFull

      for (const l of kept) {
        const a = get(l.pid)
        a.invoices.add(inv.invoice_id)
        a.refundedQty += l.back
        if (l.keep <= 0) continue
        const value = l.price * l.keep
        const share = keptSelling > 0 ? discount * (value / keptSelling) : 0
        a.qty += l.keep
        a.sales += value - share
        a.cost += l.buy * l.keep
        const prev = a.list.find(x => x.order_id === o.order_id && !x.exchange)
        if (prev) { prev.qty += l.keep; prev.amount += value - share }
        else a.list.push({ invoice: invNo, order_id: o.order_id, qty: l.keep, amount: value - share })
      }
    }

    // Exchanges: returned item comes off, the new item goes on.
    const givenIds = Array.from(new Set(exchanges.flatMap(e => e.items.filter(i => i.item_type === 'exchange').map(i => i.product_id))))
    const prices = givenIds.length
      ? await prisma.tbl_product_price.findMany({ where: { product_id: { in: givenIds } }, select: { product_id: true, shop_id: true, buying_price: true } })
      : []
    const buyAt = (pid: number, sid: number) => {
      const own = prices.find(p => p.product_id === pid && p.shop_id === sid) ?? prices.find(p => p.product_id === pid)
      return Number(own?.buying_price ?? 0)
    }
    for (const ex of exchanges) {
      if (!countedOrders.has(ex.order_id)) continue
      const given = ex.items.filter(i => i.item_type === 'exchange')
      const givenValue = given.reduce((s, i) => s + Number(i.sub_total), 0)
      const disc = Number(ex.exchange_discount ?? 0)
      for (const it of ex.items) {
        const q = Number(it.qty) || 0
        const value = Number(it.sub_total) || 0
        const a = get(it.product_id)
        if (it.item_type === 'returned') {
          a.qty -= q
          a.sales -= value
          a.cost -= (buyingInOrder.get(`${ex.order_id}:${it.product_id}`) ?? buyAt(it.product_id, ex.shop_id)) * q
          a.exchangedBack += q
          // the customer swapped it away: that sale no longer counts for this product
          const s = a.list.find(x => x.order_id === ex.order_id && !x.exchange)
          if (s) { s.qty -= q; s.amount -= value; if (s.qty <= 0.0001) a.list.splice(a.list.indexOf(s), 1) }
        } else {
          a.qty += q
          a.sales += value - (givenValue > 0 ? disc * (value / givenValue) : 0)
          a.cost += buyAt(it.product_id, ex.shop_id) * q
          a.exchangedOut += q
          a.list.push({ invoice: invoiceOf.get(ex.order_id) || `Order #${ex.order_id}`, order_id: ex.order_id, qty: q,
            amount: value - (givenValue > 0 ? disc * (value / givenValue) : 0), exchange: true })
        }
      }
    }

    const boughtBy = new Map<number, { qty: number; value: number }>()
    for (const p of purchased) {
      const b = boughtBy.get(p.product_id) ?? { qty: 0, value: 0 }
      const back = sentBackBy.get(p.purchase_product_id) ?? { qty: 0, value: 0 }
      b.qty += (Number(p.qty) || 0) - back.qty
      b.value += (Number(p.qty) || 0) * (Number(p.unit_price) || 0) - back.value
      boughtBy.set(p.product_id, b)
      get(p.product_id)
    }

    const ids = Array.from(acc.keys())
    if (ids.length === 0) return { success: true, items: [], scopeLabel, invoiceCount: counted, tax: 0 }

    // Stock right now (this franchise, or all of them for Head Office).
    const stock = await prisma.tbl_inventory.groupBy({
      by: ['product_id'],
      where: { product_id: { in: ids }, ...(shopId ? { shop_id: shopId } : {}) },
      _sum: { product_quantity: true },
    })
    const stockBy = new Map(stock.map(s => [s.product_id, Number(s._sum.product_quantity ?? 0)]))

    const products = await prisma.tbl_product.findMany({
      where: { product_id: { in: ids } },
      select: { product_id: true, product_code: true, product_name: true, barcode: true, category: { select: { category_name: true } } },
    })
    const info = new Map(products.map(p => [p.product_id, p]))

    const items: ItemSale[] = ids.map(pid => {
      const a = acc.get(pid)!
      const p = info.get(pid)
      const sales = r2(a.sales), cost = r2(a.cost)
      return {
        product_id: pid,
        code: p?.product_code || '',
        name: p?.product_name || `Product #${pid}`,
        barcode: p?.barcode || '',
        category: p?.category?.category_name || 'Uncategorized',
        qty: Math.round(a.qty * 10) / 10,
        sales, cost, profit: r2(sales - cost),
        invoices: a.invoices.size,
        refundedQty: Math.round(a.refundedQty * 10) / 10,
        exchangedBack: Math.round(a.exchangedBack * 10) / 10,
        exchangedOut: Math.round(a.exchangedOut * 10) / 10,
        bought: Math.round((boughtBy.get(pid)?.qty ?? 0) * 10) / 10,
        boughtValue: r2(boughtBy.get(pid)?.value ?? 0),
        stockNow: Math.round((stockBy.get(pid) ?? 0) * 10) / 10,
        sales_list: a.list.map(x => ({ ...x, qty: Math.round(x.qty * 10) / 10, amount: r2(x.amount) })),
      }
    })
      // keep products that sold, were bought, or were refunded / swapped
      .filter(i => Math.abs(i.qty) > 0.0001 || Math.abs(i.sales) > 0.005 || i.refundedQty > 0 || i.exchangedBack > 0 || i.bought > 0)
      .sort((a, b) => b.sales - a.sales)

    return { success: true, items, scopeLabel, invoiceCount: counted, tax: r2(taxTotal) }
  } catch (err) {
    console.error('FetchCategorySales failed:', err)
    return { success: false, message: 'Could not load sales by category.' }
  }
}
