/** Shared rules for shop expenses (pure — used by the server actions and the screen). */

export const DEFAULT_EXPENSE_TAGS: { name: string; color: string }[] = [
  { name: 'Kitchen', color: '#f97316' },
  { name: 'Daily', color: '#0ea5e9' },
  { name: 'Rent', color: '#8b5cf6' },
  { name: 'Electricity & bills', color: '#eab308' },
  { name: 'Salaries', color: '#10b981' },
  { name: 'Transport', color: '#6366f1' },
  { name: 'Maintenance', color: '#ef4444' },
  { name: 'Other', color: '#64748b' },
]

export const EXPENSE_PAYMENT_METHODS: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank transfer',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
  card: 'Card',
  cheque: 'Cheque',
}

export const TAG_COLORS = ['#f97316', '#0ea5e9', '#8b5cf6', '#eab308', '#10b981', '#6366f1', '#ef4444', '#64748b', '#ec4899', '#14b8a6']

export type ExpenseInput = {
  expense_date: string   // YYYY-MM-DD
  title: string
  amount: number | string
  tag: string
  payment_method: string
  note?: string | null
}

export type CleanExpense = { expense_date: string; title: string; amount: number; tag: string; payment_method: string; note: string | null }

/** Checks and tidies an expense before it is saved. */
export function cleanExpense(input: ExpenseInput, today = new Date()): { ok: true; value: CleanExpense } | { ok: false; error: string } {
  const title = String(input?.title ?? '').trim().replace(/\s+/g, ' ')
  if (!title) return { ok: false, error: 'Enter what the expense was for.' }
  if (title.length > 150) return { ok: false, error: 'The description is too long (150 characters max).' }

  const amount = Math.round(Number(input?.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: 'Enter an amount greater than 0.' }
  if (amount > 1_000_000_000) return { ok: false, error: 'That amount is too large.' }

  const date = String(input?.expense_date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) return { ok: false, error: 'Choose a valid date.' }
  const limit = new Date(today); limit.setDate(limit.getDate() + 1)
  if (new Date(`${date}T00:00:00`) > limit) return { ok: false, error: 'The date can\'t be in the future.' }

  const tag = String(input?.tag ?? '').trim().replace(/\s+/g, ' ')
  if (!tag) return { ok: false, error: 'Choose a tag (e.g. Kitchen or Daily).' }
  if (tag.length > 50) return { ok: false, error: 'The tag name is too long (50 characters max).' }

  const payment_method = String(input?.payment_method ?? 'cash')
  if (!EXPENSE_PAYMENT_METHODS[payment_method]) return { ok: false, error: 'Choose how it was paid.' }

  const note = String(input?.note ?? '').trim().slice(0, 2000) || null
  return { ok: true, value: { expense_date: date, title, amount, tag, payment_method, note } }
}

/** Tag name tidy-up: trimmed, single spaces, at most 50 characters. */
export function cleanTagName(name: string): string | null {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (!n || n.length > 50) return null
  return n
}
