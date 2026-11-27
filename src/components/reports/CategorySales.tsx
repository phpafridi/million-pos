'use client'

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { FetchCategorySales, ItemSale, ItemInvoice } from './actions/FetchCategorySales'
import { FetchReportShops, ReportShop } from './actions/FetchProductReport'
import { localDateString } from '@/lib/dateTime'
import { downloadXlsx, Cell } from '@/lib/xlsxWriter'

type SortKey = 'name' | 'category' | 'qty' | 'bought' | 'stockNow' | 'sales' | 'cost' | 'profit' | 'margin'
type CatRow = { category: string; items: ItemSale[]; products: number; qty: number; bought: number; stockNow: number; sales: number; cost: number; profit: number }

const q1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100
const margin = (profit: number, sales: number) => (sales > 0 ? (profit / sales) * 100 : 0)

export default function CategorySales({ currency, isSuperAdmin, company }: { currency: string; isSuperAdmin: boolean; company: string }) {
  const first = localDateString(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [startDate, setStartDate] = useState(first)
  const [endDate, setEndDate] = useState(localDateString())
  const [shops, setShops] = useState<ReportShop[]>([])
  const [shopId, setShopId] = useState<number | ''>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [items, setItems] = useState<ItemSale[] | null>(null)
  const [meta, setMeta] = useState({ scopeLabel: '', invoiceCount: 0, tax: 0, start: '', end: '' })

  const [view, setView] = useState<'category' | 'item'>('category')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const q = useDeferredValue(search).trim().toLowerCase()
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'sales', desc: true })
  const [open, setOpen] = useState<Set<string>>(new Set())

  useEffect(() => { if (isSuperAdmin) FetchReportShops().then(setShops).catch(() => setShops([])) }, [isSuperAdmin])

  const generate = async () => {
    setLoading(true); setError('')
    const res = await FetchCategorySales(startDate, endDate, shopId || null)
    setLoading(false)
    if (!res.success) { setItems(null); setError(res.message); return }
    setItems(res.items)
    setMeta({ scopeLabel: res.scopeLabel, invoiceCount: res.invoiceCount, tax: res.tax, start: startDate, end: endDate })
    setOpen(new Set()); setCategory(''); setSearch('')
  }

  const categories = useMemo(() => Array.from(new Set((items || []).map(i => i.category))).sort(), [items])

  // items after the category filter + search
  const shown = useMemo(() => (items || []).filter(i =>
    (!category || i.category === category) &&
    (!q || i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q) || i.barcode.toLowerCase().includes(q) || i.category.toLowerCase().includes(q))
  ), [items, category, q])

  const total = useMemo(() => shown.reduce((t, i) => ({
    qty: t.qty + i.qty, bought: t.bought + i.bought, stockNow: t.stockNow + i.stockNow, sales: t.sales + i.sales, cost: t.cost + i.cost, profit: t.profit + i.profit,
  }), { qty: 0, bought: 0, stockNow: 0, sales: 0, cost: 0, profit: 0 }), [shown])

  const sorter = (a: { sales: number; profit: number; cost: number; qty: number; bought: number; stockNow: number }, b: typeof a, nameA: string, nameB: string) => {
    const d = sort.desc ? -1 : 1
    switch (sort.key) {
      case 'name': case 'category': return nameA.localeCompare(nameB) * d
      case 'margin': return (margin(a.profit, a.sales) - margin(b.profit, b.sales)) * d
      default: return (a[sort.key] - b[sort.key]) * d
    }
  }

  const cats: CatRow[] = useMemo(() => {
    const m = new Map<string, CatRow>()
    for (const i of shown) {
      const c = m.get(i.category) ?? { category: i.category, items: [], products: 0, qty: 0, bought: 0, stockNow: 0, sales: 0, cost: 0, profit: 0 }
      c.items.push(i); c.products++; c.qty += i.qty; c.bought += i.bought; c.stockNow += i.stockNow; c.sales += i.sales; c.cost += i.cost; c.profit += i.profit
      m.set(i.category, c)
    }
    return Array.from(m.values()).sort((a, b) => sorter(a, b, a.category, b.category))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, sort])

  const sortedItems = useMemo(() => [...shown].sort((a, b) =>
    sort.key === 'category' ? (a.category.localeCompare(b.category) || b.sales - a.sales) * (sort.desc ? -1 : 1) : sorter(a, b, a.name, b.name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [shown, sort])

  const money = (n: number) => n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
  const fmtQty = (n: number) => q1(n).toString()
  const pct = (n: number) => `${n.toFixed(1)}%`
  const filtering = !!category || !!q

  const Th = ({ k, children, left }: { k: SortKey; children: React.ReactNode; left?: boolean }) => (
    <th onClick={() => setSort(s => ({ key: k, desc: s.key === k ? !s.desc : k !== 'name' && k !== 'category' }))}
      style={{ cursor: 'pointer', textAlign: left ? 'left' : 'right', whiteSpace: 'nowrap', userSelect: 'none' }} title="Click to sort">
      {children}{sort.key === k ? (sort.desc ? ' ▼' : ' ▲') : ''}
    </th>
  )

  const exportExcel = () => {
    if (!items) return
    const catSheet: Cell[][] = [['Category', 'Products', 'Bought', 'Sold', 'In stock now', `Sales (${currency})`, `Cost (${currency})`, `Profit (${currency})`, 'Margin %'],
      ...cats.map(c => [c.category, c.products, q1(c.bought), q1(c.qty), q1(c.stockNow), r2(c.sales), r2(c.cost), r2(c.profit), r2(margin(c.profit, c.sales))]),
      ['Total', shown.length, q1(total.bought), q1(total.qty), q1(total.stockNow), r2(total.sales), r2(total.cost), r2(total.profit), r2(margin(total.profit, total.sales))],
      [], [`${company || ''} — ${meta.scopeLabel} — ${meta.start} to ${meta.end}${category ? ` — category ${category}` : ''}${q ? ` — search "${q}"` : ''}`],
      ['Amounts are after discounts, refunds and exchanges, excluding tax. Bought = purchased in the date range. In stock now = current stock.']]
    const itemSheet: Cell[][] = [['Code', 'Product', 'Barcode', 'Category', 'Bought', `Bought cost (${currency})`, 'Sold', 'In stock now', 'Avg price', `Sales (${currency})`, `Cost (${currency})`, `Profit (${currency})`, 'Margin %', 'Invoice numbers', 'Refunded qty', 'Exchanged back', 'Given in exchange'],
      ...sortedItems.map(i => [i.code, i.name, i.barcode, i.category, i.bought, i.boughtValue, q1(i.qty), i.stockNow, i.qty > 0 ? r2(i.sales / i.qty) : '', r2(i.sales), r2(i.cost), r2(i.profit), r2(margin(i.profit, i.sales)),
        i.sales_list.map(x => `${x.invoice} (${x.qty}${x.exchange ? ', exchange' : ''})`).join(', '), i.refundedQty, i.exchangedBack, i.exchangedOut]),
      ['', 'Total', '', '', q1(total.bought), r2(shown.reduce((s, i) => s + i.boughtValue, 0)), q1(total.qty), q1(total.stockNow), '', r2(total.sales), r2(total.cost), r2(total.profit), r2(margin(total.profit, total.sales))]]
    downloadXlsx(`sales-by-category-${meta.start}-to-${meta.end}.xlsx`, [
      { name: 'By category', rows: catSheet, widths: [24, 10, 9, 9, 12, 16, 16, 16, 11] },
      { name: 'By item', rows: itemSheet, widths: [14, 36, 16, 18, 9, 14, 9, 12, 11, 14, 14, 14, 10, 50, 12, 14, 16] },
    ])
  }

  const print = () => {
    const el = document.getElementById('cat-sales-print')
    if (!el) return
    const w = window.open('', '_blank', 'width=1000,height=800')
    w?.document.write(`<html><head><title>Sales by ${view === 'category' ? 'Category' : 'Item'}</title><style>
      body{font-family:Arial,sans-serif;padding:20px;color:#111;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-bottom:10px}th,td{border:1px solid #ddd;padding:4px 6px;text-align:right}
      th{background:#f1f5f9}.l{text-align:left}.no-print,.bar{display:none!important}
    </style></head><body><h2>${company || ''} — Sales by ${view === 'category' ? 'Category' : 'Item'}</h2>
      <p>${meta.scopeLabel} · ${meta.start} to ${meta.end}${category ? ` · Category: ${category}` : ''}${q ? ` · Search: ${q}` : ''}</p>${el.innerHTML}</body></html>`)
    w?.document.close(); w?.focus(); setTimeout(() => w?.print(), 300)
  }

  const toggle = (c: string) => setOpen(prev => { const n = new Set(prev); n.has(c) ? n.delete(c) : n.add(c); return n })
  const num: React.CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap' }
  const profitColor = (n: number) => (n >= 0 ? '#15803d' : '#b91c1c')

  const itemCells = (i: ItemSale) => (
    <>
      <td style={{ ...num, color: '#15803d' }}>{i.bought ? fmtQty(i.bought) : '—'}</td>
      <td style={{ ...num, fontWeight: 600 }}>{fmtQty(i.qty)}</td>
      <td style={{ ...num, color: i.stockNow <= 0 ? '#b91c1c' : '#4338ca', fontWeight: 600 }}>{fmtQty(i.stockNow)}</td>
      <td style={num}>{i.qty > 0 ? money(r2(i.sales / i.qty)) : '—'}</td>
      <td style={num}>{money(i.sales)}</td>
      <td style={num}>{money(i.cost)}</td>
      <td style={{ ...num, color: profitColor(i.profit), fontWeight: 600 }}>{money(i.profit)}</td>
      <td style={num}>{pct(margin(i.profit, i.sales))}</td>
    </>
  )
  const itemNote = (i: ItemSale) => {
    const bits = [
      i.refundedQty > 0 ? `${fmtQty(i.refundedQty)} refunded` : '',
      i.exchangedBack > 0 ? `${fmtQty(i.exchangedBack)} swapped back` : '',
      i.exchangedOut > 0 ? `${fmtQty(i.exchangedOut)} given in exchange` : '',
    ].filter(Boolean)
    return bits.length ? <div style={{ fontSize: 10.5, color: '#6b7280' }}>{bits.join(' · ')}</div> : null
  }
  const invoices = (i: ItemSale) => <InvoiceList list={i.sales_list} money={money} />

  return (
    <>
      <div className="rpt-form-area no-print">
        <div className="rpt-form-row" style={{ flexWrap: 'wrap' }}>
          {isSuperAdmin && (
            <div className="rpt-field">
              <label>Franchise</label>
              <select className="rpt-input" value={shopId} onChange={e => setShopId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">All franchises</option>
                {shops.map(s => <option key={s.shop_id} value={s.shop_id}>{s.shop_name}</option>)}
              </select>
            </div>
          )}
          <div className="rpt-field">
            <label>Start Date</label>
            <input type="date" className="rpt-input" value={startDate} onChange={e => setStartDate(e.target.value)} />
          </div>
          <div className="rpt-field">
            <label>End Date</label>
            <input type="date" className="rpt-input" value={endDate} onChange={e => setEndDate(e.target.value)} />
          </div>
          <button className="rpt-btn rpt-btn-primary" onClick={generate} disabled={loading}>
            {loading ? <><i className="fa fa-spinner fa-spin" /> Generating…</> : <><i className="fa fa-search" style={{ marginRight: 6 }} />Generate</>}
          </button>
        </div>
        {error && <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{error}</div>}
      </div>

      {items && items.length > 0 && (
        <>
          <div className="rpt-actions no-print">
            <button className="rpt-btn" onClick={exportExcel} style={{ background: '#15803d', color: '#fff' }}><i className="fa fa-file-excel-o" style={{ marginRight: 6 }} />Export Excel</button>
            <button className="rpt-btn rpt-btn-print" onClick={print}><i className="fa fa-print" style={{ marginRight: 6 }} />Print</button>
            <span style={{ marginLeft: 'auto', color: '#6b7280', fontSize: 12 }}>{meta.scopeLabel} · {meta.invoiceCount} invoices · {meta.start} → {meta.end}</span>
          </div>

          <div className="rpt-form-area no-print" style={{ paddingTop: 12, paddingBottom: 12 }}>
            <div className="rpt-form-row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div className="rpt-field" style={{ flex: '0 0 auto' }}>
                <label>View</label>
                <div style={{ display: 'flex', border: '1px solid #d1d5db', borderRadius: 8, overflow: 'hidden' }}>
                  {(['category', 'item'] as const).map(v => (
                    <button key={v} type="button" onClick={() => setView(v)}
                      style={{ border: 'none', padding: '9px 16px', cursor: 'pointer', fontWeight: 600, fontSize: 13,
                        background: view === v ? '#1a1a2e' : '#fff', color: view === v ? '#fff' : '#374151' }}>
                      {v === 'category' ? 'By category' : 'By item'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rpt-field">
                <label>Category</label>
                <select className="rpt-input" value={category} onChange={e => setCategory(e.target.value)}>
                  <option value="">All categories</option>
                  {categories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="rpt-field" style={{ flex: 2, minWidth: 220 }}>
                <label>Search item</label>
                <input className="rpt-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Product name, code or barcode…" />
              </div>
              {filtering && <button type="button" className="rpt-btn" onClick={() => { setCategory(''); setSearch('') }}><i className="fa fa-times" style={{ marginRight: 6 }} />Clear</button>}
            </div>
          </div>
        </>
      )}

      <div className="rpt-body">
        {!items ? (
          <div className="rpt-empty"><i className="fa fa-tags" />{loading ? 'Loading…' : 'Choose a date range and click Generate to see sales by category and by item.'}</div>
        ) : items.length === 0 ? (
          <div className="rpt-empty"><i className="fa fa-tags" />No sales in this date range.</div>
        ) : (
          <div id="cat-sales-print">
            <style>{`
              .cs-table thead th,.cs-table tbody td,.cs-table tfoot td{padding:9px 8px}
              .cs-table thead th{letter-spacing:0;font-size:11.5px}
            `}</style>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(112px,1fr))', gap: 10, marginBottom: 14 }}>
              {[
                [view === 'category' ? 'Categories' : 'Items', String(view === 'category' ? cats.length : shown.length), '#1a1a2e'],
                ['Bought', fmtQty(total.bought), '#15803d'],
                ['Sold', fmtQty(total.qty), '#1e40af'],
                ['In stock now', fmtQty(total.stockNow), '#4338ca'],
                ['Sales', `${currency} ${money(total.sales)}`, '#1a1a2e'],
                ['Cost', `${currency} ${money(total.cost)}`, '#6b7280'],
                ['Profit', `${currency} ${money(total.profit)}`, profitColor(total.profit)],
                ['Margin', pct(margin(total.profit, total.sales)), profitColor(total.profit)],
              ].map(([label, val, color]) => (
                <div key={label} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 12px' }}>
                  <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: .3 }}>{label}</div>
                  <div style={{ fontSize: 19, fontWeight: 700, color }}>{val}</div>
                </div>
              ))}
            </div>

            {shown.length === 0 ? (
              <div className="rpt-empty" style={{ padding: '30px 0' }}><i className="fa fa-filter" />Nothing matches this filter.</div>
            ) : view === 'category' ? (
              <div className="rpt-table-wrap" style={{ overflowX: 'auto' }}>
                <table className="rpt-table cs-table" data-testid="cat-table" style={{ minWidth: 860 }}>
                  <thead>
                    <tr>
                      <th className="no-print" style={{ width: 24 }}></th>
                      <Th k="category" left>Category</Th>
                      <th style={{ textAlign: 'right' }}>Products</th>
                      <Th k="bought">Bought</Th><Th k="qty">Sold</Th><Th k="stockNow">In stock</Th>
                      <Th k="sales">Sales</Th><Th k="cost">Cost</Th><Th k="profit">Profit</Th><Th k="margin">Margin</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {cats.map(c => {
                      const isOpen = open.has(c.category) || !!q
                      return (
                        <React.Fragment key={c.category}>
                          <tr onClick={() => toggle(c.category)} style={{ cursor: 'pointer', background: isOpen ? '#f8fafc' : undefined }}>
                            <td className="no-print" style={{ color: '#6b7280' }}>{isOpen ? '▾' : '▸'}</td>
                            <td className="l" style={{ textAlign: 'left', fontWeight: 700 }}>{c.category}</td>
                            <td style={num}>{c.products}</td>
                            <td style={{ ...num, color: '#15803d' }}>{c.bought ? fmtQty(c.bought) : '—'}</td>
                            <td style={{ ...num, fontWeight: 600 }}>{fmtQty(c.qty)}</td>
                            <td style={{ ...num, color: '#4338ca', fontWeight: 600 }}>{fmtQty(c.stockNow)}</td>
                            <td style={{ ...num, fontWeight: 700 }}>{money(c.sales)}</td>
                            <td style={num}>{money(c.cost)}</td>
                            <td style={{ ...num, color: profitColor(c.profit), fontWeight: 700 }}>{money(c.profit)}</td>
                            <td style={num}>{pct(margin(c.profit, c.sales))}</td>
                          </tr>
                          {isOpen && [...c.items].sort((a, b) => sorter(a, b, a.name, b.name)).map(i => (
                            <tr key={i.product_id} style={{ background: '#fafafa', fontSize: 12.5 }}>
                              <td className="no-print"></td>
                              <td className="l" style={{ textAlign: 'left', paddingLeft: 22 }} colSpan={2}>
                                {i.name} <span style={{ color: '#6b7280' }}>{i.code}</span>{itemNote(i)}{invoices(i)}
                              </td>
                              <td style={{ ...num, color: '#15803d' }}>{i.bought ? fmtQty(i.bought) : '—'}</td>
                              <td style={num}>{fmtQty(i.qty)}</td>
                              <td style={{ ...num, color: i.stockNow <= 0 ? '#b91c1c' : '#4338ca' }}>{fmtQty(i.stockNow)}</td>
                              <td style={num}>{money(i.sales)}</td>
                              <td style={num}>{money(i.cost)}</td>
                              <td style={{ ...num, color: profitColor(i.profit) }}>{money(i.profit)}</td>
                              <td style={num}>{pct(margin(i.profit, i.sales))}</td>
                            </tr>
                          ))}
                        </React.Fragment>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ fontWeight: 700, background: '#f1f5f9' }}>
                      <td className="no-print"></td>
                      <td className="l" style={{ textAlign: 'left' }}>Total ({cats.length} categor{cats.length === 1 ? 'y' : 'ies'})</td>
                      <td style={num}>{shown.length}</td>
                      <td style={num}>{fmtQty(total.bought)}</td>
                      <td style={num}>{fmtQty(total.qty)}</td>
                      <td style={num}>{fmtQty(total.stockNow)}</td>
                      <td style={num}>{money(total.sales)}</td>
                      <td style={num}>{money(total.cost)}</td>
                      <td style={num}>{money(total.profit)}</td>
                      <td style={num}>{pct(margin(total.profit, total.sales))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <div className="rpt-table-wrap" style={{ overflowX: 'auto' }}>
                <table className="rpt-table cs-table" data-testid="item-table" style={{ minWidth: 980 }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Code</th>
                      <Th k="name" left>Product</Th>
                      <Th k="category" left>Category</Th>
                      <Th k="bought">Bought</Th><Th k="qty">Sold</Th><Th k="stockNow">In stock</Th>
                      <th style={{ textAlign: 'right' }}>Avg price</th>
                      <Th k="sales">Sales</Th><Th k="cost">Cost</Th><Th k="profit">Profit</Th><Th k="margin">Margin</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedItems.map(i => (
                      <tr key={i.product_id}>
                        <td className="l" style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>{i.code}</td>
                        <td className="l" style={{ textAlign: 'left', fontWeight: 600 }}>{i.name}{itemNote(i)}{invoices(i)}</td>
                        <td className="l" style={{ textAlign: 'left', fontSize: 12, color: '#6b7280' }}>{i.category}</td>
                        {itemCells(i)}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ fontWeight: 700, background: '#f1f5f9' }}>
                      <td></td>
                      <td className="l" style={{ textAlign: 'left' }}>Total ({shown.length} item{shown.length === 1 ? '' : 's'})</td>
                      <td></td>
                      <td style={num}>{fmtQty(total.bought)}</td>
                      <td style={num}>{fmtQty(total.qty)}</td>
                      <td style={num}>{fmtQty(total.stockNow)}</td>
                      <td></td>
                      <td style={num}>{money(total.sales)}</td>
                      <td style={num}>{money(total.cost)}</td>
                      <td style={num}>{money(total.profit)}</td>
                      <td style={num}>{pct(margin(total.profit, total.sales))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            <p style={{ fontSize: 11, color: '#6b7280', margin: '6px 0 0' }}>
              Amounts are after discounts, refunds and exchanges, excluding tax{meta.tax > 0 ? ` (tax in this period: ${currency} ${money(meta.tax)})` : ''}.
              Exchanged items are counted as the product the customer took.
              Bought = purchased in this date range · In stock = stock right now · Click an invoice number to open it.
            </p>
          </div>
        )}
      </div>
    </>
  )
}

/** The invoices an item sold on — first few shown, the rest behind "+N more". Each opens the invoice. */
function InvoiceList({ list, money }: { list: ItemInvoice[]; money: (n: number) => string }) {
  const [all, setAll] = useState(false)
  if (!list.length) return null
  const shown = all ? list : list.slice(0, 4)
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4, fontWeight: 400 }}>
      {shown.map((x, k) => (
        <Link key={k} href={`/dashboard/order-process/invoice/${x.order_id}?isOrder=false`}
          title={`${x.qty} sold for ${money(x.amount)}${x.exchange ? ' (given in an exchange)' : ''}`}
          style={{ fontSize: 10.5, padding: '1px 6px', borderRadius: 4, textDecoration: 'none', whiteSpace: 'nowrap',
            background: x.exchange ? '#ede9fe' : '#eef2ff', color: x.exchange ? '#5b21b6' : '#3730a3', border: `1px solid ${x.exchange ? '#ddd6fe' : '#e0e7ff'}` }}>
          {x.invoice}{x.qty !== 1 ? ` ×${x.qty}` : ''}{x.exchange ? ' · exch' : ''}
        </Link>
      ))}
      {list.length > 4 && (
        <button type="button" className="no-print" onClick={e => { e.stopPropagation(); setAll(v => !v) }}
          style={{ fontSize: 10.5, border: 'none', background: 'transparent', color: '#4f46e5', cursor: 'pointer', padding: '1px 4px' }}>
          {all ? 'show less' : `+${list.length - 4} more`}
        </button>
      )}
    </div>
  )
}
