'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/getShopScope'

export type PaymentAccountType = 'bank' | 'easypaisa'

export type PaymentAccount = {
  account_id: number
  shop_id: number
  type: PaymentAccountType
  title: string
  holder_name: string
  account_no: string
  is_default: boolean
}

const TYPES: PaymentAccountType[] = ['bank', 'easypaisa']

const toDto = (a: any): PaymentAccount => ({
  account_id: a.account_id, shop_id: a.shop_id, type: a.type, title: a.title,
  holder_name: a.holder_name, account_no: a.account_no, is_default: a.is_default,
})

/** The shop whose accounts we work with: your own franchise, or — for Head
 *  Office selling on behalf of a franchise — the shop picked on the sale screen. */
async function resolveShop(shopIdOverride?: number): Promise<number | null> {
  const scope = await getShopScope()
  if (scope.isSuperAdmin) return shopIdOverride ?? scope.shopId ?? null
  return scope.shopId ?? null
}

export async function FetchPaymentAccounts(shopIdOverride?: number): Promise<PaymentAccount[]> {
  try {
    const shopId = await resolveShop(shopIdOverride)
    if (!shopId) return []
    const rows = await prisma.tbl_payment_account.findMany({
      where: { shop_id: shopId, is_active: true },
      orderBy: [{ type: 'asc' }, { is_default: 'desc' }, { account_id: 'asc' }],
    })
    return rows.map(toDto)
  } catch (err) {
    console.error('FetchPaymentAccounts error:', err)
    return []
  }
}

export async function SavePaymentAccount(input: {
  account_id?: number
  type: PaymentAccountType
  title: string
  holder_name?: string
  account_no: string
  is_default?: boolean
}): Promise<{ success: boolean; message: string }> {
  try {
    const shopId = await resolveShop()
    if (!shopId) return { success: false, message: 'Open this page from a franchise account.' }
    if (!TYPES.includes(input.type)) return { success: false, message: 'Choose Bank or Easypaisa.' }
    const title = String(input.title || '').trim().slice(0, 120)
    const account_no = String(input.account_no || '').trim().slice(0, 64)
    const holder_name = String(input.holder_name || '').trim().slice(0, 120)
    if (!title) return { success: false, message: input.type === 'bank' ? 'Enter the bank name.' : 'Enter a title for this account.' }
    if (!account_no) return { success: false, message: input.type === 'bank' ? 'Enter the account number or IBAN.' : 'Enter the Easypaisa mobile number.' }

    // First account of a type becomes its default automatically.
    const countOfType = await prisma.tbl_payment_account.count({ where: { shop_id: shopId, type: input.type, is_active: true } })
    const makeDefault = Boolean(input.is_default) || (countOfType === 0 && !input.account_id)

    await prisma.$transaction(async (tx) => {
      if (makeDefault) {
        await tx.tbl_payment_account.updateMany({ where: { shop_id: shopId, type: input.type }, data: { is_default: false } })
      }
      if (input.account_id) {
        const existing = await tx.tbl_payment_account.findFirst({ where: { account_id: input.account_id, shop_id: shopId, is_active: true } })
        if (!existing) throw new Error('NOT_FOUND')
        await tx.tbl_payment_account.update({
          where: { account_id: input.account_id },
          data: { type: input.type, title, holder_name, account_no, ...(makeDefault ? { is_default: true } : {}) },
        })
      } else {
        await tx.tbl_payment_account.create({
          data: { shop_id: shopId, type: input.type, title, holder_name, account_no, is_default: makeDefault },
        })
      }
    })
    return { success: true, message: input.account_id ? 'Account updated' : 'Account added' }
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return { success: false, message: 'That account no longer exists.' }
    console.error('SavePaymentAccount error:', err)
    return { success: false, message: 'Could not save the account. Try again.' }
  }
}

export async function SetDefaultPaymentAccount(accountId: number): Promise<{ success: boolean; message: string }> {
  try {
    const shopId = await resolveShop()
    const acc = shopId ? await prisma.tbl_payment_account.findFirst({ where: { account_id: accountId, shop_id: shopId, is_active: true } }) : null
    if (!acc) return { success: false, message: 'That account no longer exists.' }
    await prisma.$transaction([
      prisma.tbl_payment_account.updateMany({ where: { shop_id: acc.shop_id, type: acc.type }, data: { is_default: false } }),
      prisma.tbl_payment_account.update({ where: { account_id: accountId }, data: { is_default: true } }),
    ])
    return { success: true, message: 'Default updated' }
  } catch (err) {
    console.error('SetDefaultPaymentAccount error:', err)
    return { success: false, message: 'Could not update. Try again.' }
  }
}

/** Hides the account (old orders keep pointing at it). If it was the default,
 *  the oldest remaining account of the same type becomes default. */
export async function RemovePaymentAccount(accountId: number): Promise<{ success: boolean; message: string }> {
  try {
    const shopId = await resolveShop()
    const acc = shopId ? await prisma.tbl_payment_account.findFirst({ where: { account_id: accountId, shop_id: shopId, is_active: true } }) : null
    if (!acc) return { success: false, message: 'That account no longer exists.' }
    const wasDefault = acc.is_default
    await prisma.$transaction(async (tx) => {
      await tx.tbl_payment_account.update({ where: { account_id: accountId }, data: { is_active: false, is_default: false } })
      if (wasDefault) {
        const next = await tx.tbl_payment_account.findFirst({ where: { shop_id: acc.shop_id, type: acc.type, is_active: true }, orderBy: { account_id: 'asc' } })
        if (next) await tx.tbl_payment_account.update({ where: { account_id: next.account_id }, data: { is_default: true } })
      }
    })
    return { success: true, message: 'Account removed' }
  } catch (err) {
    console.error('RemovePaymentAccount error:', err)
    return { success: false, message: 'Could not remove. Try again.' }
  }
}
