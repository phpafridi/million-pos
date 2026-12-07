'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope, scopeWhere } from '@/lib/getShopScope'

export interface PurchaseReportRow {
  id: number
  ref: string
  supplier: string
  date: string
  items: {
    code: string
    name: string
    barcode: string
    category: string
    unit: string
    price: number
    qty: number
    total: number          // net: after goods returned to the supplier
    returnedQty: number    // in the same unit as qty
    returnedValue: number
  }[]
  grandTotal: number       // net: purchase total − returned to supplier (0 when cancelled)
  originalTotal: number    // what the purchase was before any return
  returnedAmount: number
  status: string           // 'active' | 'partly_returned' | 'returned' | 'cancelled'
  shopName?: string
}

export default async function FetchPurchaseReport(
  startDate: string,
  endDate: string
): Promise<PurchaseReportRow[]> {
  try {
    // Parse dates and include full end day
    const start = new Date(startDate)
    const end = new Date(endDate)
    end.setHours(23, 59, 59, 999)

    const scope = await getShopScope()
    const purchases = await prisma.tbl_purchase.findMany({
      where: {
        datetime: {
          gte: start,
          lte: end,
        },
        ...scopeWhere(scope),
      },
      include: {
        supplier: true,
        shop: { select: { shop_name: true } },
        details: {
          include: {
            product: { include: { category: { select: { category_name: true } } } },
          },
        },
      },
      orderBy: {
        purchase_id: 'desc',
      },
    })

    // What went back to the supplier, per purchase line
    const returned = purchases.length === 0 ? [] : await prisma.tbl_purchase_return_item.groupBy({
      by: ['purchase_product_id'],
      where: { return_record: { purchase_id: { in: purchases.map(p => p.purchase_id) } } },
      _sum: { qty: true, sub_total: true },
    })
    const returnedBy = new Map(returned.map(r => [r.purchase_product_id, { qty: Number(r._sum.qty ?? 0), value: Number(r._sum.sub_total ?? 0) }]))

    return purchases.map<PurchaseReportRow>((p) => ({
      id: p.purchase_id,
      ref: p.purchase_order_number,
      supplier: p.supplier.supplier_name,
      date: p.datetime.toISOString().split('T')[0],
      items: p.details.map((d) => {
        const packetSize = Number(d.product.packet_size) ?? 0  // Convert to number
        const qtyAsNumber = Number(d.qty)                     // Convert to number
        
        // Check if quantity is multiple of packet size (whole packets)
        const isWholePackets = packetSize > 0 && qtyAsNumber % packetSize === 0
        const displayQty = isWholePackets ? (qtyAsNumber / packetSize) : qtyAsNumber
        const displayUnit = isWholePackets ? 'packet' : d.product.measurement_units
        const ret = returnedBy.get(d.purchase_product_id) ?? { qty: 0, value: 0 }
        const returnedQty = isWholePackets ? ret.qty / packetSize : ret.qty

        const price = Number(d.unit_price)  // Convert to number
        const total = Math.round((Number(d.sub_total) - ret.value) * 100) / 100 // net of returns
        
        return {
          code: d.product.product_code,
          name: d.product.product_name,
          barcode: d.product.barcode || '',
          category: d.product.category?.category_name || 'Uncategorized',
          unit: displayUnit,
          price: price,
          qty: displayQty,
          total: total,
          returnedQty: Math.round(returnedQty * 10) / 10,
          returnedValue: Math.round(ret.value * 100) / 100,
        }
      }),
      grandTotal: Math.round((Number(p.grand_total) - Number(p.returned_amount ?? 0)) * 100) / 100,
      originalTotal: Number(p.grand_total),
      returnedAmount: Number(p.returned_amount ?? 0),
      status: p.status || 'active',
      shopName: p.shop?.shop_name,
    }))
  } catch (error) {
    console.error('Error fetching purchase report:', error)
    return []
  }
}