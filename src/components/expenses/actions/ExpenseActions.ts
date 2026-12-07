'use server'

import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/getShopScope'
import { sessionHasPermission } from '@/lib/serverPermissions'
import { logActivity } from '@/lib/auditLog'
import { toFriendlyError } from '@/lib/friendlyError'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { cleanExpense, cleanTagName, DEFAULT_EXPENSE_TAGS, TAG_COLORS } from '@/lib/expenses'
import type { ExpenseInput } from '@/lib/expenses'

// NOTE: a 'use server' file may only export async functions (types are fine).

const PAGE = '/dashboard/expenses'           // can see the page and add expenses
const EDIT = 'action:edit-expense'           // can change or delete existing ones

export type ExpenseTag = { tag_id: number; name: string; color: string }
export type ExpenseRow = {
  expense_id: number
  shop_id: number
  shop_name: string
  expense_date: string // YYYY-MM-DD
  title: string
  amount: number
  tag: string
  payment_method: string
  note: string | null
  created_by: string
  created_at: string
}

type Result<T = {}> = ({ success: true } & T) | { success: false; message: string }

const ymd = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`) // a DATE column: no time zone shift

async function userName() {
  const s = await getServerSession(authOptions)
  return s?.user?.name || s?.user?.email || 'Unknown'
}

/** The tags of this franchise. The first time, the usual ones are created (Kitchen, Daily, Rent ...). */
export async function FetchExpenseTags(): Promise<ExpenseTag[]> {
  try {
    if (!(await sessionHasPermission(PAGE, 'view'))) return []
    const scope = await getShopScope()
    if (scope.isSuperAdmin || !scope.shopId) {
      // Head Office: every tag name in use anywhere, for the filter
      const rows = await prisma.tbl_expense_tag.findMany({ orderBy: { name: 'asc' } })
      const seen = new Map<string, ExpenseTag>()
      for (const r of rows) if (!seen.has(r.name)) seen.set(r.name, { tag_id: r.tag_id, name: r.name, color: r.color })
      return Array.from(seen.values())
    }
    const shopId = scope.shopId
    let rows = await prisma.tbl_expense_tag.findMany({ where: { shop_id: shopId }, orderBy: { tag_id: 'asc' } })
    if (rows.length === 0) {
      await prisma.tbl_expense_tag.createMany({ data: DEFAULT_EXPENSE_TAGS.map(t => ({ shop_id: shopId, name: t.name, color: t.color })), skipDuplicates: true })
      rows = await prisma.tbl_expense_tag.findMany({ where: { shop_id: shopId }, orderBy: { tag_id: 'asc' } })
    }
    return rows.map(r => ({ tag_id: r.tag_id, name: r.name, color: r.color }))
  } catch (err) {
    console.error('FetchExpenseTags failed:', err)
    return []
  }
}

export async function AddExpenseTag(name: string): Promise<Result<{ tag: ExpenseTag }>> {
  try {
    if (!(await sessionHasPermission(PAGE, 'edit'))) return { success: false, message: 'You do not have permission to manage expenses.' }
    const scope = await getShopScope()
    if (scope.isSuperAdmin || !scope.shopId) return { success: false, message: 'Head Office can only view expenses.' }
    const clean = cleanTagName(name)
    if (!clean) return { success: false, message: 'Enter a tag name (up to 50 characters).' }
    const existing = await prisma.tbl_expense_tag.findFirst({ where: { shop_id: scope.shopId, name: clean } })
    if (existing) return { success: true, tag: { tag_id: existing.tag_id, name: existing.name, color: existing.color } }
    const count = await prisma.tbl_expense_tag.count({ where: { shop_id: scope.shopId } })
    const row = await prisma.tbl_expense_tag.create({ data: { shop_id: scope.shopId, name: clean, color: TAG_COLORS[count % TAG_COLORS.length] } })
    return { success: true, tag: { tag_id: row.tag_id, name: row.name, color: row.color } }
  } catch (err) {
    console.error('AddExpenseTag failed:', err)
    return { success: false, message: toFriendlyError(err) }
  }
}

/** Removes a tag from the list. Expenses already saved with it keep their tag. */
export async function DeleteExpenseTag(tagId: number): Promise<Result> {
  try {
    if (!(await sessionHasPermission(EDIT, 'edit'))) return { success: false, message: 'You do not have permission to change expense tags.' }
    const scope = await getShopScope()
    if (scope.isSuperAdmin || !scope.shopId) return { success: false, message: 'Head Office can only view expenses.' }
    const n = await prisma.tbl_expense_tag.deleteMany({ where: { tag_id: Number(tagId), shop_id: scope.shopId } })
    return n.count ? { success: true } : { success: false, message: 'Tag not found.' }
  } catch (err) {
    console.error('DeleteExpenseTag failed:', err)
    return { success: false, message: toFriendlyError(err) }
  }
}

export type ExpenseListResult = { success: true; rows: ExpenseRow[]; scopeLabel: string; canAdd: boolean; canEdit: boolean } | { success: false; message: string }

/** Expenses in a date range — a franchise sees its own; Head Office all of them, or one franchise. */
export async function FetchExpenses(startDate: string, endDate: string, shopIdFilter?: number | null): Promise<ExpenseListResult> {
  try {
    if (!(await sessionHasPermission(PAGE, 'view'))) return { success: false, message: 'You do not have permission to view expenses.' }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return { success: false, message: 'Choose a start and end date.' }
    if (startDate > endDate) return { success: false, message: 'Start date is after end date.' }
    const scope = await getShopScope()
    const allShops = scope.isSuperAdmin || scope.shopId === null
    const shopId = allShops ? (shopIdFilter ? Number(shopIdFilter) : null) : Number(scope.shopId)

    const rows = await prisma.tbl_expense.findMany({
      where: { expense_date: { gte: asDate(startDate), lte: asDate(endDate) }, ...(shopId ? { shop_id: shopId } : {}) },
      orderBy: [{ expense_date: 'desc' }, { expense_id: 'desc' }],
    })
    const shops = await prisma.tbl_shop.findMany({ select: { shop_id: true, shop_name: true } })
    const shopName = new Map(shops.map(s => [s.shop_id, s.shop_name]))

    const canAdd = !allShops && (await sessionHasPermission(PAGE, 'edit'))
    const canEdit = !allShops && (await sessionHasPermission(EDIT, 'edit'))
    return {
      success: true,
      scopeLabel: shopId ? (shopName.get(shopId) || 'Franchise') : 'All franchises',
      canAdd, canEdit,
      rows: rows.map(r => ({
        expense_id: r.expense_id,
        shop_id: r.shop_id,
        shop_name: shopName.get(r.shop_id) || '',
        expense_date: ymd(r.expense_date),
        title: r.title,
        amount: Number(r.amount),
        tag: r.tag,
        payment_method: r.payment_method,
        note: r.note,
        created_by: r.created_by,
        created_at: r.created_at.toISOString(),
      })),
    }
  } catch (err) {
    console.error('FetchExpenses failed:', err)
    return { success: false, message: 'Could not load expenses.' }
  }
}

/** Adds an expense, or changes one when expense_id is given. */
export async function SaveExpense(input: ExpenseInput & { expense_id?: number | null }): Promise<Result<{ expense_id: number }>> {
  try {
    const editing = Boolean(input?.expense_id)
    if (!(await sessionHasPermission(editing ? EDIT : PAGE, 'edit'))) {
      return { success: false, message: editing ? 'You do not have permission to change expenses.' : 'You do not have permission to add expenses.' }
    }
    const scope = await getShopScope()
    if (scope.isSuperAdmin || !scope.shopId) return { success: false, message: 'Head Office can only view expenses.' }
    const shopId = scope.shopId
    const checked = cleanExpense(input)
    if (!checked.ok) return { success: false, message: checked.error }
    const v = checked.value

    // A tag typed for the first time joins the list.
    await prisma.tbl_expense_tag.upsert({
      where: { shop_id_name: { shop_id: shopId, name: v.tag } },
      update: {},
      create: { shop_id: shopId, name: v.tag, color: TAG_COLORS[(await prisma.tbl_expense_tag.count({ where: { shop_id: shopId } })) % TAG_COLORS.length] },
    })

    const data = { expense_date: asDate(v.expense_date), title: v.title, amount: v.amount, tag: v.tag, payment_method: v.payment_method, note: v.note }
    let id: number
    if (editing) {
      const n = await prisma.tbl_expense.updateMany({ where: { expense_id: Number(input.expense_id), shop_id: shopId }, data })
      if (!n.count) return { success: false, message: 'Expense not found.' }
      id = Number(input.expense_id)
    } else {
      const row = await prisma.tbl_expense.create({ data: { ...data, shop_id: shopId, created_by: await userName() } })
      id = row.expense_id
    }
    await logActivity({
      action: editing ? 'expense.update' : 'expense.create', entityType: 'expense', entityId: id,
      description: `${editing ? 'Expense changed' : 'Expense added'}: ${v.title} — ${v.amount.toFixed(2)} (${v.tag}, ${v.expense_date})`,
      shopIdOverride: shopId,
    })
    return { success: true, expense_id: id }
  } catch (err) {
    console.error('SaveExpense failed:', err)
    return { success: false, message: toFriendlyError(err) }
  }
}

export async function DeleteExpense(expenseId: number): Promise<Result> {
  try {
    if (!(await sessionHasPermission(EDIT, 'edit'))) return { success: false, message: 'You do not have permission to delete expenses.' }
    const scope = await getShopScope()
    if (scope.isSuperAdmin || !scope.shopId) return { success: false, message: 'Head Office can only view expenses.' }
    const row = await prisma.tbl_expense.findFirst({ where: { expense_id: Number(expenseId), shop_id: scope.shopId } })
    if (!row) return { success: false, message: 'Expense not found.' }
    await prisma.tbl_expense.delete({ where: { expense_id: row.expense_id } })
    await logActivity({
      action: 'expense.delete', entityType: 'expense', entityId: row.expense_id,
      description: `Expense deleted: ${row.title} — ${Number(row.amount).toFixed(2)} (${row.tag})`,
      shopIdOverride: scope.shopId,
    })
    return { success: true }
  } catch (err) {
    console.error('DeleteExpense failed:', err)
    return { success: false, message: toFriendlyError(err) }
  }
}
