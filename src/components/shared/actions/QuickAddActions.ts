'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope, scopeShopIdForWrite } from '@/lib/getShopScope'
import { shopIdForNewRecord, sharedOrOwnWhere } from '@/lib/syncSettings'
import { logActivity } from '@/lib/auditLog'

// Add a customer (from the till) or a supplier (from a new purchase) without
// leaving the screen. A 'use server' file may only export async functions.

export type QuickParty = {
  id: number
  name: string
  phone: string
  discount: number
  existed: boolean   // true = someone with this phone was already saved; that one is returned
}

type Result = { success: true; party: QuickParty } | { success: false; message: string }

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const phoneKey = (p: string) => p.replace(/[^\d+]/g, '')

async function actingScope(overrideShopId?: number) {
  const scope = await getShopScope()
  return scope.isSuperAdmin && overrideShopId ? { ...scope, shopId: overrideShopId } : scope
}

export async function QuickAddCustomer(input: { name: string; phone?: string; address?: string }, overrideShopId?: number): Promise<Result> {
  try {
    const name = clean(input.name, 100)
    const phone = clean(input.phone, 30)
    const address = clean(input.address, 500)
    if (name.length < 2) return { success: false, message: 'Enter the customer name.' }
    if (/^walk\s*-?\s*in/i.test(name)) return { success: false, message: 'Pick a real name — Walking Client already exists.' }

    const scope = await actingScope(overrideShopId)

    // Same phone already saved (in this franchise or shared)? Use that customer instead of a duplicate.
    if (phoneKey(phone).length >= 7) {
      const same = await prisma.tbl_customer.findMany({
        where: sharedOrOwnWhere(scope as any),
        select: { customer_id: true, customer_name: true, phone: true, discount: true },
      })
      const hit = same.find(c => phoneKey(c.phone || '') === phoneKey(phone))
      if (hit) return { success: true, party: { id: hit.customer_id, name: hit.customer_name, phone: hit.phone, discount: Number(hit.discount) || 0, existed: true } }
    }

    const shop_id = await shopIdForNewRecord('customers', scope as any, scopeShopIdForWrite(scope as any))
    let created = null
    for (let i = 0; i < 5 && !created; i++) {
      const customer_code = 100000 + Math.floor(Math.random() * 899999999)
      try {
        created = await prisma.tbl_customer.create({
          data: { customer_code, shop_id, customer_name: name, email: '', phone, address, discount: '0' },
          select: { customer_id: true, customer_name: true, phone: true },
        })
      } catch (e: any) {
        if (e?.code !== 'P2002') throw e // only retry a clashing customer_code
      }
    }
    if (!created) return { success: false, message: 'Could not save the customer — please try again.' }

    await logActivity({ action: 'customer.create', entityType: 'customer', entityId: created.customer_id, description: `Added customer ${name}${phone ? ` (${phone})` : ''} from the till` }).catch(() => {})
    return { success: true, party: { id: created.customer_id, name: created.customer_name, phone: created.phone, discount: 0, existed: false } }
  } catch (err) {
    console.error('QuickAddCustomer failed:', err)
    return { success: false, message: 'Could not save the customer.' }
  }
}

export async function QuickAddSupplier(input: { name: string; company?: string; phone?: string; address?: string }, overrideShopId?: number): Promise<Result> {
  try {
    const name = clean(input.name, 100)
    const company = clean(input.company, 100) || name
    const phone = clean(input.phone, 30)
    const address = clean(input.address, 500)
    if (name.length < 2) return { success: false, message: 'Enter the supplier name.' }

    const scope = await actingScope(overrideShopId)
    const shop_id = await shopIdForNewRecord('suppliers', scope as any, scopeShopIdForWrite(scope as any))

    if (phoneKey(phone).length >= 7) {
      const same = await prisma.tbl_supplier.findMany({
        where: { OR: [{ shop_id: null }, { shop_id: scope.shopId ?? 1 }] },
        select: { supplier_id: true, supplier_name: true, phone: true },
      })
      const hit = same.find(s => phoneKey(s.phone || '') === phoneKey(phone))
      if (hit) return { success: true, party: { id: hit.supplier_id, name: hit.supplier_name, phone: hit.phone, discount: 0, existed: true } }
    }

    const created = await prisma.tbl_supplier.create({
      data: { shop_id, warehouse_only: false, company_name: company, supplier_name: name, email: '', phone, address },
      select: { supplier_id: true, supplier_name: true, phone: true },
    })
    await logActivity({ action: 'supplier.create', entityType: 'supplier', entityId: created.supplier_id, description: `Added supplier ${name}${phone ? ` (${phone})` : ''} from a new purchase` }).catch(() => {})
    return { success: true, party: { id: created.supplier_id, name: created.supplier_name, phone: created.phone, discount: 0, existed: false } }
  } catch (err) {
    console.error('QuickAddSupplier failed:', err)
    return { success: false, message: 'Could not save the supplier.' }
  }
}
