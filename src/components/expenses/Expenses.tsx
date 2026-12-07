'use client'

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import {
  FetchExpenses, FetchExpenseTags, SaveExpense, DeleteExpense, AddExpenseTag, DeleteExpenseTag,
} from './actions/ExpenseActions'
import type { ExpenseRow, ExpenseTag } from './actions/ExpenseActions'
import { FetchReportShops } from '../reports/actions/FetchProductReport'
import type { ReportShop } from '../reports/actions/FetchProductReport'
import { GetBusinessProfile } from '../settings/actions/GetBusinessProfile'
import { fetchCurrency } from '../settings/actions/fetchCurrency'
import { EXPENSE_PAYMENT_METHODS } from '@/lib/expenses'
import { localDateString } from '@/lib/dateTime'
import { downloadXlsx, Cell } from '@/lib/xlsxWriter'
import PdfButton from '../shared/PdfButton'
import ExpensesPDF from './ExpensesPDF'

type Form = { expense_id: number | null; expense_date: string; title: string; amount: string; tag: string; payment_method: string; note: string }
const emptyForm = (): Form => ({ expense_id: null, expense_date: localDateString(), title: '', amount: '', tag: '', payment_method: 'cash', note: '' })

const money = (n: number) => n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

/** Shop running costs (kitchen, daily, rent ...) with tags, totals by tag and PDF / Excel downloads. */
export default function Expenses() {
  const { data: session } = useSession()
  const isSuperAdmin = Boolean((session?.user as any)?.is_super_admin)

  const [currency, setCurrency] = useState('Rs')
  const [company, setCompany] = useState('')
  const [tags, setTags] = useState<ExpenseTag[]>([])
  const [shops, setShops] = useState<ReportShop[]>([])

  const first = localDateString(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [startDate, setStartDate] = useState(first)
  const [endDate, setEndDate] = useState(localDateString())
  const [shopId, setShopId] = useState<number | ''>('')
  const [rows, setRows] = useState<ExpenseRow[]>([])
  const [meta, setMeta] = useState({ scopeLabel: '', canAdd: false, canEdit: false, start: first, end: localDateString() })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [tagFilter, setTagFilter] = useState('')
  const [search, setSearch] = useState('')
  const q = useDeferredValue(search).trim().toLowerCase()

  const [form, setForm] = useState<Form>(emptyForm())
  const [saving, setSaving] = useState(false)
  const [newTag, setNewTag] = useState('')
  const [showTagEditor, setShowTagEditor] = useState(false)

  const load = async (s = startDate, e = endDate, shop = shopId) => {
    setLoading(true); setError('')
    const res = await FetchExpenses(s, e, shop || null)
    setLoading(false)
    if (!res.success) { setError(res.message); setRows([]); return }
    setRows(res.rows)
    setMeta({ scopeLabel: res.scopeLabel, canAdd: res.canAdd, canEdit: res.canEdit, start: s, end: e })
  }

  useEffect(() => {
    GetBusinessProfile().then(p => setCompany(p?.company_name || '')).catch(() => {})
    fetchCurrency().then(c => setCurrency(c?.currency || 'Rs')).catch(() => {})
    FetchExpenseTags().then(setTags).catch(() => setTags([]))
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (isSuperAdmin) FetchReportShops().then(setShops).catch(() => setShops([])) }, [isSuperAdmin])

  const colorOf = useMemo(() => {
    const m = new Map(tags.map(t => [t.name, t.color]))
    return (name: string) => m.get(name) || '#64748b'
  }, [tags])

  const shown = useMemo(() => rows.filter(r =>
    (!tagFilter || r.tag === tagFilter) &&
    (!q || r.title.toLowerCase().includes(q) || (r.note || '').toLowerCase().includes(q) || r.tag.toLowerCase().includes(q) || r.created_by.toLowerCase().includes(q))
  ), [rows, tagFilter, q])

  const total = shown.reduce((s, r) => s + r.amount, 0)
  const byTag = useMemo(() => {
    const m = new Map<string, { amount: number; count: number }>()
    for (const r of rows.filter(r => !q || r.title.toLowerCase().includes(q) || (r.note || '').toLowerCase().includes(q) || r.tag.toLowerCase().includes(q))) {
      const b = m.get(r.tag) ?? { amount: 0, count: 0 }
      b.amount += r.amount; b.count++
      m.set(r.tag, b)
    }
    return Array.from(m.entries()).sort((a, b) => b[1].amount - a[1].amount)
  }, [rows, q])
  const byTagTotal = byTag.reduce((s, [, b]) => s + b.amount, 0)
  const days = Math.max(1, Math.round((new Date(meta.end).getTime() - new Date(meta.start).getTime()) / 86400000) + 1)
  const showShop = isSuperAdmin && !shopId

  const save = async () => {
    setSaving(true)
    const res = await SaveExpense({ ...form, amount: form.amount, expense_id: form.expense_id })
    setSaving(false)
    if (!res.success) return toast.error(res.message)
    toast.success(form.expense_id ? 'Expense updated' : 'Expense added')
    if (!tags.some(t => t.name === form.tag.trim())) FetchExpenseTags().then(setTags)
    setForm({ ...emptyForm(), expense_date: form.expense_date, tag: form.expense_id ? '' : form.tag, payment_method: form.payment_method })
    load()
  }

  const edit = (r: ExpenseRow) => {
    setForm({ expense_id: r.expense_id, expense_date: r.expense_date, title: r.title, amount: String(r.amount), tag: r.tag, payment_method: r.payment_method, note: r.note || '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const remove = async (r: ExpenseRow) => {
    if (!window.confirm(`Delete "${r.title}" (${currency} ${money(r.amount)})?`)) return
    const res = await DeleteExpense(r.expense_id)
    if (!res.success) return toast.error(res.message)
    toast.success('Expense deleted')
    if (form.expense_id === r.expense_id) setForm(emptyForm())
    load()
  }

  const addTag = async () => {
    const res = await AddExpenseTag(newTag)
    if (!res.success) return toast.error(res.message)
    setNewTag('')
    setTags(await FetchExpenseTags())
    setForm(f => ({ ...f, tag: res.tag.name }))
  }

  const removeTag = async (t: ExpenseTag) => {
    if (!window.confirm(`Remove the tag "${t.name}" from the list? Expenses already saved with it keep it.`)) return
    const res = await DeleteExpenseTag(t.tag_id)
    if (!res.success) return toast.error(res.message)
    setTags(await FetchExpenseTags())
  }

  const exportExcel = () => {
    const list: Cell[][] = [['Date', 'Description', 'Tag', 'Paid by', ...(showShop ? ['Franchise'] : []), `Amount (${currency})`, 'Note', 'Added by'],
      ...shown.map(r => [r.expense_date, r.title, r.tag, EXPENSE_PAYMENT_METHODS[r.payment_method] || r.payment_method, ...(showShop ? [r.shop_name] : []), r.amount, r.note || '', r.created_by]),
      ['', 'Total', '', '', ...(showShop ? [''] : []), Math.round(total * 100) / 100]]
    const tagSheet: Cell[][] = [['Tag', 'Entries', `Amount (${currency})`, 'Share %'],
      ...byTag.map(([name, b]) => [name, b.count, Math.round(b.amount * 100) / 100, byTagTotal > 0 ? Math.round((b.amount / byTagTotal) * 1000) / 10 : 0]),
      ['Total', byTag.reduce((s, [, b]) => s + b.count, 0), Math.round(byTagTotal * 100) / 100, 100],
      [], [`${company || ''} — ${meta.scopeLabel} — ${meta.start} to ${meta.end}`]]
    downloadXlsx(`expenses-${meta.start}-to-${meta.end}${tagFilter ? `-${tagFilter.replace(/[^\w-]+/g, '_')}` : ''}.xlsx`, [
      { name: 'Expenses', rows: list, widths: [12, 36, 18, 14, ...(showShop ? [18] : []), 14, 36, 16] },
      { name: 'By tag', rows: tagSheet, widths: [24, 10, 16, 10] },
    ])
  }

  const print = () => {
    const el = document.getElementById('expenses-print')
    if (!el) return
    const w = window.open('', '_blank', 'width=1000,height=800')
    w?.document.write(`<html><head><title>Expenses</title><style>
      body{font-family:Arial,sans-serif;padding:20px;color:#111;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-bottom:12px}th,td{border:1px solid #ddd;padding:5px 6px;text-align:left}
      th{background:#f1f5f9}.r{text-align:right}.no-print{display:none!important}
      .chip{border:1px solid #ccc;border-radius:10px;padding:1px 7px;font-size:11px}
    </style></head><body><h2>${company || ''} — Expenses</h2>
      <p>${meta.scopeLabel} · ${meta.start} to ${meta.end}${tagFilter ? ` · Tag: ${tagFilter}` : ''}${q ? ` · Search: ${q}` : ''}</p>${el.innerHTML}</body></html>`)
    w?.document.close(); w?.focus(); setTimeout(() => w?.print(), 300)
  }

  const card: React.CSSProperties = { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, marginBottom: 16 }
  const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: .4, marginBottom: 4, display: 'block' }

  return (
    <section className="content" style={{ padding: 16 }}>
      <h3 style={{ margin: '0 0 14px', fontWeight: 700 }}><i className="fa fa-money" style={{ marginRight: 8 }} />Expenses</h3>

      {meta.canAdd && (
        <div style={card} className="no-print">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <b style={{ fontSize: 15 }}>{form.expense_id ? 'Edit expense' : 'Add expense'}</b>
            {form.expense_id && <button className="btn btn-default btn-sm" onClick={() => setForm(emptyForm())}>Cancel edit</button>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12 }}>
            <div><span style={label}>Date</span>
              <input type="date" className="form-control" value={form.expense_date} max={localDateString()} onChange={e => setForm({ ...form, expense_date: e.target.value })} /></div>
            <div style={{ gridColumn: 'span 2' }}><span style={label}>Description</span>
              <input className="form-control" value={form.title} maxLength={150} placeholder="e.g. Tea and milk for staff" onChange={e => setForm({ ...form, title: e.target.value })} /></div>
            <div><span style={label}>Amount ({currency})</span>
              <input type="number" min={0} step="0.01" className="form-control" value={form.amount} placeholder="0" onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
            <div><span style={label}>Paid by</span>
              <select className="form-control" value={form.payment_method} onChange={e => setForm({ ...form, payment_method: e.target.value })}>
                {Object.entries(EXPENSE_PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
          </div>
          <div style={{ marginTop: 12 }}>
            <span style={label}>Tag</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              {tags.map(t => {
                const on = form.tag === t.name
                return (
                  <button key={t.tag_id} type="button" onClick={() => setForm({ ...form, tag: on ? '' : t.name })}
                    style={{ border: `1.5px solid ${t.color}`, background: on ? t.color : '#fff', color: on ? '#fff' : t.color, borderRadius: 16, padding: '4px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                    {t.name}
                    {showTagEditor && meta.canEdit && (
                      <span title="Remove tag" onClick={e => { e.stopPropagation(); removeTag(t) }} style={{ marginLeft: 6, opacity: .8 }}>×</span>
                    )}
                  </button>
                )
              })}
              <input className="form-control input-sm" style={{ width: 150 }} value={newTag} placeholder="+ New tag" maxLength={50}
                onChange={e => setNewTag(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (newTag.trim()) addTag() } }} />
              {newTag.trim() && <button type="button" className="btn btn-default btn-sm" onClick={addTag}>Add tag</button>}
              {meta.canEdit && (
                <button type="button" className="btn btn-link btn-sm" onClick={() => setShowTagEditor(v => !v)}>{showTagEditor ? 'Done' : 'Edit tags'}</button>
              )}
            </div>
          </div>
          <div style={{ marginTop: 12, display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 220 }}><span style={label}>Note (optional)</span>
              <input className="form-control" value={form.note} placeholder="Receipt no., who was paid…" onChange={e => setForm({ ...form, note: e.target.value })} /></div>
            <button className="btn btn-primary" onClick={save} disabled={saving} style={{ minWidth: 150, height: 34 }}>
              {saving ? <><i className="fa fa-spinner fa-spin" /> Saving…</> : form.expense_id ? <><i className="fa fa-save" /> Save changes</> : <><i className="fa fa-plus" /> Add expense</>}
            </button>
          </div>
        </div>
      )}

      <div style={card} className="no-print">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
          {isSuperAdmin && (
            <div><span style={label}>Franchise</span>
              <select className="form-control" value={shopId} onChange={e => setShopId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">All franchises</option>
                {shops.map(s => <option key={s.shop_id} value={s.shop_id}>{s.shop_name}</option>)}
              </select></div>
          )}
          <div><span style={label}>From</span><input type="date" className="form-control" value={startDate} onChange={e => setStartDate(e.target.value)} /></div>
          <div><span style={label}>To</span><input type="date" className="form-control" value={endDate} onChange={e => setEndDate(e.target.value)} /></div>
          <button className="btn btn-default" onClick={() => load()} disabled={loading} style={{ height: 34 }}><i className="fa fa-search" /> Show</button>
          <div style={{ flex: 1, minWidth: 200 }}><span style={label}>Search</span>
            <input className="form-control" value={search} placeholder="Description, note, tag…" onChange={e => setSearch(e.target.value)} /></div>
          <div style={{ display: 'flex', gap: 6 }}>
            <PdfButton className="btn btn-danger" label="PDF" fileName={`expenses-${meta.start}-to-${meta.end}${tagFilter ? `-${tagFilter.replace(/[^\w-]+/g, '_')}` : ''}.pdf`}
              make={() => <ExpensesPDF rows={shown} company={company} scopeLabel={meta.scopeLabel} start={meta.start} end={meta.end} tag={tagFilter} search={q} currency={currency} showShop={showShop} />} />
            <button className="btn btn-success" onClick={exportExcel}><i className="fa fa-file-excel-o" /> Excel</button>
            <button className="btn btn-info" onClick={print}><i className="fa fa-print" /> Print</button>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          <button type="button" onClick={() => setTagFilter('')}
            style={{ border: '1.5px solid #1a1a2e', background: !tagFilter ? '#1a1a2e' : '#fff', color: !tagFilter ? '#fff' : '#1a1a2e', borderRadius: 16, padding: '3px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
            All tags
          </button>
          {byTag.map(([name]) => {
            const c = colorOf(name), on = tagFilter === name
            return (
              <button key={name} type="button" onClick={() => setTagFilter(on ? '' : name)}
                style={{ border: `1.5px solid ${c}`, background: on ? c : '#fff', color: on ? '#fff' : c, borderRadius: 16, padding: '3px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                {name}
              </button>
            )
          })}
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      <div id="expenses-print">
        <style>{`.exp-table th,.exp-table td{text-align:left;vertical-align:middle}.exp-table .r{text-align:right}`}</style>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12, marginBottom: 16 }}>
          {[
            [tagFilter ? `Total — ${tagFilter}` : 'Total expenses', `${currency} ${money(total)}`, '#b91c1c'],
            ['Entries', String(shown.length), '#1a1a2e'],
            ['Average per day', `${currency} ${money(total / days)}`, '#1e40af'],
            ['Biggest tag', byTag[0] ? `${byTag[0][0]}` : '—', byTag[0] ? colorOf(byTag[0][0]) : '#64748b'],
          ].map(([l, v, c]) => (
            <div key={l} style={{ ...card, marginBottom: 0, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: .3 }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: c }}>{v}</div>
            </div>
          ))}
        </div>

        {byTag.length > 0 && (
          <div style={card}>
            <b style={{ display: 'block', marginBottom: 8 }}>By tag <span style={{ fontWeight: 400, color: '#6b7280', fontSize: 12 }}>· {meta.start} to {meta.end}</span></b>
            <table className="table table-condensed exp-table" style={{ marginBottom: 0 }}>
              <tbody>
                {byTag.map(([name, b]) => {
                  const pct = byTagTotal > 0 ? (b.amount / byTagTotal) * 100 : 0
                  return (
                    <tr key={name} style={{ cursor: 'pointer', background: tagFilter === name ? '#f8fafc' : undefined }} onClick={() => setTagFilter(tagFilter === name ? '' : name)}>
                      <td style={{ width: 170, border: 'none' }}><span className="chip" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, background: colorOf(name), marginRight: 8 }} />{name}</td>
                      <td style={{ border: 'none' }} className="no-print">
                        <div style={{ height: 10, background: '#f1f5f9', borderRadius: 5, overflow: 'hidden', marginTop: 4 }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: colorOf(name) }} />
                        </div>
                      </td>
                      <td className="r" style={{ width: 70, textAlign: 'right', border: 'none', color: '#6b7280' }}>{b.count}×</td>
                      <td className="r" style={{ width: 120, textAlign: 'right', border: 'none', fontWeight: 700 }}>{currency} {money(b.amount)}</td>
                      <td className="r" style={{ width: 60, textAlign: 'right', border: 'none', color: '#6b7280' }}>{pct.toFixed(1)}%</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
          <table className="table table-striped exp-table" style={{ marginBottom: 0, minWidth: 760 }}>
            <thead style={{ background: '#f1f5f9' }}>
              <tr>
                <th style={{ width: 100 }}>Date</th>
                <th>Description</th>
                <th>Tag</th>
                <th>Paid by</th>
                {showShop && <th>Franchise</th>}
                <th className="r" style={{ textAlign: 'right' }}>Amount</th>
                <th>Added by</th>
                {meta.canEdit && <th className="no-print" style={{ width: 80 }}></th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24 }}>Loading…</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24, color: '#6b7280' }}>
                  {rows.length === 0 ? 'No expenses in this date range yet.' : 'Nothing matches this filter.'}
                </td></tr>
              ) : shown.map(r => (
                <tr key={r.expense_id} style={{ background: form.expense_id === r.expense_id ? '#fffbeb' : undefined }}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.expense_date}</td>
                  <td>{r.title}{r.note && <div style={{ fontSize: 11, color: '#6b7280' }}>{r.note}</div>}</td>
                  <td><span className="chip" style={{ fontSize: 11.5, fontWeight: 700, padding: '2px 9px', borderRadius: 10, whiteSpace: 'nowrap', color: colorOf(r.tag), background: `${colorOf(r.tag)}1a`, border: `1px solid ${colorOf(r.tag)}55` }}>{r.tag}</span></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{EXPENSE_PAYMENT_METHODS[r.payment_method] || r.payment_method}</td>
                  {showShop && <td>{r.shop_name}</td>}
                  <td className="r" style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{money(r.amount)}</td>
                  <td style={{ fontSize: 12, color: '#6b7280' }}>{r.created_by}</td>
                  {meta.canEdit && (
                    <td className="no-print" style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn btn-default btn-xs" title="Edit" onClick={() => edit(r)}><i className="fa fa-pencil" /></button>{' '}
                      <button className="btn btn-danger btn-xs" title="Delete" onClick={() => remove(r)}><i className="fa fa-trash" /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {shown.length > 0 && (
              <tfoot>
                <tr style={{ fontWeight: 800, background: '#f8fafc' }}>
                  <td colSpan={showShop ? 5 : 4}>Total ({shown.length} entries)</td>
                  <td className="r" style={{ textAlign: 'right' }}>{currency} {money(total)}</td>
                  <td colSpan={meta.canEdit ? 2 : 1}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </section>
  )
}
