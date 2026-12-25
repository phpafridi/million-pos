'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope, scopeWhere } from '@/lib/getShopScope'

export default async function FetchPurchaseHistory() {
  try {
    const scope = await getShopScope()
    const purchases = await prisma.tbl_purchase.findMany({
      where: scopeWhere(scope),
      orderBy: {
        purchase_id: 'desc',
      },
      include: {
        supplier: true,
        details: {
          include: {
            product: {
              select: {
                product_name: true,
                measurement_units: true,
                packet_size: true,
                attributes: {
                  select: { attribute_name: true, attribute_value: true },
                },
              },
            },
          },
        },
      },
    })

    // Convert all Decimal fields to numbers
    return purchases.map(purchase => ({
      ...purchase,
      grand_total: Number(purchase.grand_total), // Convert Decimal to number
      returned_amount: Number(purchase.returned_amount ?? 0), // sent back to the supplier
      net_total: Math.round((Number(purchase.grand_total) - Number(purchase.returned_amount ?? 0)) * 100) / 100,
      status: purchase.status || 'active',
      // part payment (NULL paid_amount = paid in full)
      paid_amount: purchase.paid_amount === null ? null : Number(purchase.paid_amount),
      due_amount: Number(purchase.due_amount ?? 0),
      datetime: purchase.datetime.toISOString(),
      details: purchase.details.map(detail => ({
        ...detail,
        qty: Number(detail.qty), // Convert Decimal to number
        unit_price: Number(detail.unit_price), // Convert Decimal to number
        sub_total: Number(detail.sub_total), // Convert Decimal to number
        product: detail.product ? {
          ...detail.product,
          packet_size: detail.product.packet_size ? Number(detail.product.packet_size) : null, // Convert Decimal to number
          attributes: detail.product.attributes || [],
        } : null
      }))
    }))
  } catch (err) {
    console.error('FetchPurchaseHistory error:', err)
    return []
  }
}