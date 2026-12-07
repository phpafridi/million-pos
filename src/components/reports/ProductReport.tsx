'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import FetchProduct from '../Product/actions/FetchProduct'
import { FetchProductsReport, FetchReportShops, ProductReport as Report, ReportShop, MovementType } from './actions/FetchProductReport'
import { localDateString } from '@/lib/dateTime'
import { downloadXlsx, Cell } from '@/lib/xlsxWriter'

type P = { product_id: number; product_code: string; product_name: string; barcode: string; sku: string | null; category: string }

const MAX_PRODUCTS = 200

const TYPE: Record<MovementType, { label: string; bg: string; fg: string }> = {
  purchase: { label: 'Purchase', bg: '#dcfce7', fg: '#166534' },
  sale: { label: 'Sale', bg: '#dbeafe', fg: '#1e40af' },
  refund: { label: 'Refund', bg: '#fef3c7', fg: '#92400e' },
  exchange_in: { label: 'Exchange in', bg: '#ede9fe', fg: '#5b21b6' },
  exchange_out: { label: 'Exchange out', bg: '#ede9fe', fg: '#5b21b6' },
  damage: { label: 'Damage', bg: '#fee2e2', fg: '#991b1b' },
  arrived_damaged: { label: 'Arrived damaged', bg: '#fee2e2', fg: '#991b1b' },
  transfer_out: { label: 'Transfer out', bg: '#f3f4f6', fg: '#374151' },
  returned_to_supplier: { label: 'Returned to supplier', bg: '#ffedd5', fg: '#9a3412' },
}

const q1 = (n: number) => Number(n.toFixed(1))
const fmtQty = (n: number) => q1(n).toString()
const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

/** One summary row per product, as numbers (used by screen, print and Excel). */
export function summaryOf(r: Report) {
  const s = r.stock
  return {
    bought: q1(s.purchased - s.arrivedDamaged - (s.returnedToSupplier || 0)), // net of returns to the supplier
    sold: q1(s.sold),
    refunded: q1(s.refundedIn),
    exchIn: q1(s.exchangedIn),    // came back from customers in exchanges
    exchOut: q1(s.exchangedOut),  // given to customers in exchanges
    damaged: q1(s.damaged + s.transferredOut),
    opening: q1(s.opening),
    left: q1(s.closing),
    sales: r.money.salesValue,
    profit: r.money.profit,
  }
}

export default function ProductReport({ currency, isSuperAdmin, company }: { currency: string; isSuperAdmin: boolean; company: string }) {
  const [products, setProducts] = useState<P[]>([])
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [showList, setShowList] = useState(false)
  const [picked, setPicked] = useState<P[]>([])
  const [shops, setShops] = useState<ReportShop[]>([])
  const [shopId, setShopId] = useState<number | ''>('')
  const first = localDateString(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [startDate, setStartDate] = useState(first)
  const [endDate, setEndDate] = useState(localDateString())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reports, setReports] = useState<Report[] | null>(null)
  const [ran, setRan] = useState({ start: '', end: '', shopId: '' as number | '' })
  const [open, setOpen] = useState<Set<number>>(new Set())
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    FetchProduct().then((rows: any[]) => setProducts(rows.map(p => ({
      product_id: p.product_id, product_code: p.product_code, product_name: p.product_name,
      barcode: p.barcode || '', sku: p.sku ?? null, category: p.category?.category_name || 'Uncategorized',
    })))).catch(() => setProducts([]))
    if (isSuperAdmin) FetchReportShops().then(setShops).catch(() => setShops([]))
  }, [isSuperAdmin])

  useEffect(() => {
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setShowList(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const pickedIds = useMemo(() => new Set(picked.map(p => p.product_id)), [picked])
  const categories = useMemo(() => Array.from(new Set(products.map(p => p.category))).sort(), [products])
  const inCategory = useMemo(() => products.filter(p => category && p.category === category), [products, category])
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    return products
      .filter(p => !pickedIds.has(p.product_id))
      .filter(p => !category || p.category === category)
      .filter(p => !q || p.product_name.toLowerCase().includes(q) || p.product_code.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))
      .slice(0, 12)
  }, [products, query, category, pickedIds])

  const addMany = (list: P[]) => {
    setError(''); setNotice('')
    setPicked(prev => {
      const have = new Set(prev.map(p => p.product_id))
      const fresh = list.filter(p => !have.has(p.product_id))
      const room = MAX_PRODUCTS - prev.length
      if (fresh.length > room) setNotice(`Only ${MAX_PRODUCTS} products can go in one report — ${fresh.length - room} were left out.`)
      return [...prev, ...fresh.slice(0, Math.max(0, room))]
    })
  }
  const add = (p: P) => { addMany([p]); setQuery(''); setShowList(false) }
  const remove = (id: number) => setPicked(prev => prev.filter(p => p.product_id !== id))

  // A barcode scanner types the code and presses Enter — add the exact match and stay ready for the next scan.
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const q = query.trim().toLowerCase()
    if (!q) return
    const exact = products.find(p => p.barcode.toLowerCase() === q || p.product_code.toLowerCase() === q || (p.sku || '').toLowerCase() === q)
    if (exact) {
      if (pickedIds.has(exact.product_id)) { setNotice(`${exact.product_name} is already in the list.`); setQuery('') }
      else add(exact)
    } else if (matches.length === 1) add(matches[0])
    else if (matches.length === 0) setNotice(`No product matches "${query.trim()}".`)
  }

  const generate = async () => {
    if (picked.length === 0) { setError('Add at least one product first.'); return }
    setLoading(true); setError('')
    const res = await FetchProductsReport(picked.map(p => p.product_id), startDate, endDate, shopId || null)
    setLoading(false)
    if (res.success) {
      setReports(res.reports); setRan({ start: startDate, end: endDate, shopId }); setOpen(new Set(res.reports.length <= 5 ? res.reports.map(r => r.product.product_id) : []))
      if (res.skipped) setNotice(`${res.skipped} product(s) could not be found and were skipped.`)
    } else { setReports(null); setError(res.message) }
  }

  const rows = useMemo(() => (reports || []).map(r => ({ r, s: summaryOf(r) })), [reports])
  const total = useMemo(() => rows.reduce((t, { s }) => ({
    opening: t.opening + s.opening, bought: t.bought + s.bought, sold: t.sold + s.sold, refunded: t.refunded + s.refunded, exchIn: t.exchIn + s.exchIn, exchOut: t.exchOut + s.exchOut,
    damaged: t.damaged + s.damaged, left: t.left + s.left, sales: t.sales + s.sales, profit: t.profit + s.profit,
  }), { opening: 0, bought: 0, sold: 0, refunded: 0, exchIn: 0, exchOut: 0, damaged: 0, left: 0, sales: 0, profit: 0 }), [rows])

  const scopeLabel = reports?.[0]?.scopeLabel || ''
  const showShop = isSuperAdmin && !ran.shopId
  const attrs = (r: Report) => r.product.attributes.map(a => `${a.name}: ${a.value}`).join(', ')
  const money = (n: number) => `${currency} ${n.toLocaleString('en-PK', { maximumFractionDigits: 2 })}`
  const r2 = (n: number) => Math.round(n * 100) / 100

  const exportExcel = () => {
    if (!reports) return
    const head: Cell[] = ['Code', 'Product', 'Barcode', 'Category', 'Attributes', 'Opening', 'Bought', 'Sold', 'Refunded', 'Exchange in', 'Exchange out', 'Damaged / transfer', 'Left', `Sales (${currency})`, `Profit (${currency})`]
    const summary: Cell[][] = [head, ...rows.map(({ r, s }) => [
      r.product.product_code, r.product.product_name, r.product.barcode, r.product.category, attrs(r),
      s.opening, s.bought, s.sold, s.refunded, s.exchIn, s.exchOut, s.damaged, s.left, r2(s.sales), r2(s.profit),
    ]), ['', `Total (${rows.length} products)`, '', '', '', q1(total.opening), q1(total.bought), q1(total.sold), q1(total.refunded), q1(total.exchIn), q1(total.exchOut), q1(total.damaged), q1(total.left), r2(total.sales), r2(total.profit)],
    [], [`${company || ''} — ${scopeLabel} — ${ran.start} to ${ran.end}`]]
    const mHead: Cell[] = ['Code', 'Product', 'Date', 'Type', 'Reference', 'Customer / supplier', ...(showShop ? ['Franchise'] : []), 'Qty', 'Price', 'Balance', 'Details']
    const moves: Cell[][] = [mHead]
    for (const { r, s } of rows) {
      moves.push([r.product.product_code, r.product.product_name, ran.start, 'Opening stock', '', '', ...(showShop ? [''] : []), '', '', s.opening, ''])
      for (const m of r.movements) moves.push([
        r.product.product_code, r.product.product_name, localDateString(new Date(m.date)), TYPE[m.type].label, m.reference, m.party,
        ...(showShop ? [m.shopName] : []), q1(m.qty), m.price ? r2(m.price) : '', q1(m.balance ?? 0), m.detail || '',
      ])
    }
    downloadXlsx(`product-report-${ran.start}-to-${ran.end}.xlsx`, [
      { name: 'Summary', rows: summary, widths: [12, 30, 16, 16, 30, 9, 9, 9, 10, 12, 12, 12, 9, 14, 14] },
      { name: 'Movements', rows: moves, widths: [12, 30, 12, 15, 18, 24, ...(showShop ? [18] : []), 8, 10, 9, 70] },
    ])
  }

  const print = () => {
    const el = document.getElementById('product-rpt-print')
    if (!el) return
    const w = window.open('', '_blank', 'width=1000,height=800')
    w?.document.write(`<html><head><title>Product Report</title><style>
      body{font-family:Arial,sans-serif;padding:20px;color:#111;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-bottom:10px}th,td{border:1px solid #ddd;padding:4px 5px;text-align:left}
      th{background:#f1f5f9}.no-print{display:none!important}a{color:#111;text-decoration:none}
    </style></head><body><h2>${company || ''} — Product Report</h2>${el.innerHTML}</body></html>`)
    w?.document.close(); w?.focus(); setTimeout(() => w?.print(), 300)
  }

  const toggle = (id: number) => setOpen(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const allOpen = rows.length > 0 && rows.every(({ r }) => open.has(r.product.product_id))
  const num = { textAlign: 'right' as const }

  return (
    <>
      <div className="rpt-form-area no-print">
        <div className="rpt-form-row" style={{ flexWrap: 'wrap' }}>
          <div className="rpt-field">
            <label>Category</label>
            <select className="rpt-input" value={category} onChange={e => { setCategory(e.target.value); setShowList(true) }}>
              <option value="">All categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="rpt-field" style={{ flex: 2, minWidth: 260, position: 'relative' }} ref={boxRef}>
            <label>Add products — type name / code or scan barcode</label>
            <input className="rpt-input" value={query} placeholder="Search or scan…" autoComplete="off"
              onChange={e => { setQuery(e.target.value); setShowList(true); setNotice('') }}
              onFocus={() => setShowList(true)} onKeyDown={onKey} />
            {showList && matches.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #d1d5db', borderRadius: 6, zIndex: 20, maxHeight: 300, overflowY: 'auto', boxShadow: '0 6px 18px rgba(0,0,0,.12)' }}>
                {matches.map(p => (
                  <div key={p.product_id} onMouseDown={e => { e.preventDefault(); add(p) }}
                    style={{ padding: '7px 10px', cursor: 'pointer', borderBottom: '1px solid #f3f4f6', fontSize: 13 }}
                    onMouseEnter={e => (e.currentTarget.style.background = '#eef2ff')} onMouseLeave={e => (e.currentTarget.style.background = '')}>
                    <div style={{ fontWeight: 600 }}>{p.product_name}</div>
                    <div style={{ fontSize: 11, color: '#6b7280' }}>{p.product_code}{p.barcode ? ` · ${p.barcode}` : ''} · {p.category}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {category && (
            <button type="button" className="rpt-btn" style={{ alignSelf: 'flex-end' }} onClick={() => addMany(inCategory)}
              disabled={inCategory.every(p => pickedIds.has(p.product_id))}>
              <i className="fa fa-plus" style={{ marginRight: 6 }} />Add all in {category} ({inCategory.length})
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '10px 0' }}>
          {picked.length === 0 ? (
            <span style={{ fontSize: 13, color: '#6b7280' }}>No products added yet.</span>
          ) : (
            <>
              <span style={{ fontSize: 12, color: '#6b7280', marginRight: 4 }}>{picked.length} product{picked.length === 1 ? '' : 's'}:</span>
              {picked.map(p => (
                <span key={p.product_id} data-testid="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#eef2ff', color: '#3730a3', border: '1px solid #c7d2fe', borderRadius: 14, padding: '3px 6px 3px 10px', fontSize: 12 }}>
                  {p.product_name} <span style={{ color: '#6366f1' }}>{p.product_code}</span>
                  <button type="button" aria-label={`Remove ${p.product_name}`} onClick={() => remove(p.product_id)}
                    style={{ border: 'none', background: 'transparent', color: '#4338ca', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 2px' }}>×</button>
                </span>
              ))}
              <button type="button" onClick={() => { setPicked([]); setNotice('') }} style={{ border: 'none', background: 'transparent', color: '#b91c1c', cursor: 'pointer', fontSize: 12 }}>Clear all</button>
            </>
          )}
        </div>

        <div className="rpt-form-row" style={{ flexWrap: 'wrap' }}>
          {isSuperAdmin && (
            <div className="rpt-field">
              <label>Franchise</label>
              <select className="rpt-input" value={shopId} onChange={e => setShopId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">All franchises</option>
                {shops.map(sh => <option key={sh.shop_id} value={sh.shop_id}>{sh.shop_name}</option>)}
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
        {notice && <div style={{ color: '#b45309', fontSize: 13, marginTop: 8 }}>{notice}</div>}
        {error && <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{error}</div>}
      </div>

      {reports && reports.length > 0 && (
        <div className="rpt-actions no-print">
          <button className="rpt-btn rpt-btn-excel" onClick={exportExcel} style={{ background: '#15803d', color: '#fff' }}><i className="fa fa-file-excel-o" style={{ marginRight: 6 }} />Export Excel</button>
          <button className="rpt-btn rpt-btn-print" onClick={print}><i className="fa fa-print" style={{ marginRight: 6 }} />Print</button>
          <button className="rpt-btn" onClick={() => setOpen(allOpen ? new Set() : new Set(rows.map(({ r }) => r.product.product_id)))}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
          <span style={{ marginLeft: 'auto', color: '#6b7280', fontSize: 12 }}>{scopeLabel} · {ran.start} → {ran.end}</span>
        </div>
      )}

      <div className="rpt-body">
        {!reports || reports.length === 0 ? (
          <div className="rpt-empty"><i className="fa fa-cube" />{loading ? 'Loading…' : 'Add one or more products and a date range, then click Generate.'}</div>
        ) : (
          <div id="product-rpt-print">
            <p style={{ fontSize: 12, color: '#6b7280', margin: '0 0 10px' }}>{scopeLabel} · {ran.start} to {ran.end} · {rows.length} product{rows.length === 1 ? '' : 's'}</p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10, marginBottom: 14 }}>
              {[
                ['Bought', `+${fmtQty(total.bought)}`, '#15803d'],
                ['Sold', `−${fmtQty(total.sold)}`, '#1e40af'],
                ['Left in stock', fmtQty(total.left), '#4338ca'],
                ['Sales', money(total.sales), '#1a1a2e'],
                ['Profit', money(total.profit), total.profit >= 0 ? '#15803d' : '#b91c1c'],
              ].map(([label, val, color]) => (
                <div key={label} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 12px' }}>
                  <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: .3 }}>{label}</div>
                  <div style={{ fontSize: 19, fontWeight: 700, color }}>{val}</div>
                </div>
              ))}
            </div>

            <style>{`
              .prd-wrap{overflow-x:auto}
              .prd-table{min-width:980px}
              .prd-table thead th,.prd-table tbody td,.prd-table tfoot td{padding:9px 8px}
              .prd-table thead th{letter-spacing:0;font-size:11.5px;white-space:nowrap}
              .prd-table .prd-name{min-width:170px}
              .prd-table .prd-attr{min-width:130px;max-width:200px}
              .prd-table tr.prd-open>td{padding:4px 10px 12px 30px;background:#f8fafc;text-align:left}
              .prd-moves{background:#fff;border:1px solid #e5e7eb;border-radius:8px;font-size:12.5px;max-width:900px}
              .prd-mv{display:grid;grid-template-columns:96px 120px minmax(130px,1fr) ${showShop ? '120px ' : ''}56px 84px 66px;gap:10px;align-items:center;padding:7px 12px}
              .prd-mv .n{text-align:right}
              .prd-mv .nowrap{white-space:nowrap}
              .prd-mv .span-all{grid-column:1 / span ${showShop ? 6 : 5}}
              .prd-mv-head{font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;border-bottom:2px solid #1a1a2e}
              .prd-mv-edge{background:#f1f5f9;color:#475569}
              .prd-mv-item{border-bottom:1px solid #eef0f4}
              .prd-mv-item .prd-mv{padding-bottom:2px}
              .prd-detail{padding:0 12px 8px 118px;font-size:11.5px;color:#6b7280;line-height:1.45}
              .prd-detail b{color:#374151;font-weight:600}
              .prd-detail.exch{color:#5b21b6}
              .prd-badge{border-radius:4px;padding:2px 8px;font-size:11px;font-weight:700;white-space:nowrap}
              .prd-empty{padding:10px 12px;color:#6b7280}
              @media (max-width:700px){.prd-detail{padding-left:12px}}
            `}</style>
            <div className="rpt-table-wrap prd-wrap">
              <table className="rpt-table prd-table" data-testid="summary">
                <thead>
                  <tr>
                    <th className="no-print" style={{ width: 26 }}></th>
                    <th>Code</th><th style={{ textAlign: 'left' }}>Product</th><th style={{ textAlign: 'left' }}>Attributes</th>
                    <th style={num}>Open</th><th style={num}>Bought</th><th style={num}>Sold</th><th style={num} title="Refunded by customers">Refund</th><th style={num} title="Came back from customers in exchanges">Exch. in</th><th style={num} title="Given to customers in exchanges">Exch. out</th>
                    <th style={num}>Dmg / trf</th><th style={num}>Left</th><th style={num}>Sales</th><th style={num}>Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ r, s }) => {
                    const id = r.product.product_id
                    const isOpen = open.has(id)
                    return (
                      <React.Fragment key={id}>
                        <tr onClick={() => toggle(id)} style={{ cursor: 'pointer', background: isOpen ? '#f8fafc' : undefined }}>
                          <td className="no-print" style={{ color: '#6b7280' }}>{isOpen ? '▾' : '▸'}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{r.product.product_code}</td>
                          <td className="prd-name" style={{ textAlign: 'left', fontWeight: 600 }}>{r.product.product_name}<div style={{ fontSize: 11, color: '#6b7280', fontWeight: 400 }}>{r.product.category}{r.product.barcode ? ` · ${r.product.barcode}` : ''}</div></td>
                          <td className="prd-attr" style={{ textAlign: 'left', fontSize: 12 }}>{attrs(r) || '—'}</td>
                          <td style={num}>{fmtQty(s.opening)}</td>
                          <td style={{ ...num, color: '#15803d' }}>{s.bought ? `+${fmtQty(s.bought)}` : '0'}</td>
                          <td style={{ ...num, color: '#1e40af' }}>{s.sold ? `−${fmtQty(s.sold)}` : '0'}</td>
                          <td style={{ ...num, color: s.refunded ? '#92400e' : undefined }}>{s.refunded ? `+${fmtQty(s.refunded)}` : '0'}</td>
                          <td style={{ ...num, color: s.exchIn ? '#5b21b6' : undefined }}>{s.exchIn ? `+${fmtQty(s.exchIn)}` : '0'}</td>
                          <td style={{ ...num, color: s.exchOut ? '#5b21b6' : undefined }}>{s.exchOut ? `−${fmtQty(s.exchOut)}` : '0'}</td>
                          <td style={{ ...num, color: s.damaged ? '#b91c1c' : undefined }}>{s.damaged ? `−${fmtQty(s.damaged)}` : '0'}</td>
                          <td style={{ ...num, fontWeight: 700 }}>{fmtQty(s.left)}</td>
                          <td style={num}>{s.sales.toLocaleString('en-PK', { maximumFractionDigits: 2 })}</td>
                          <td style={{ ...num, color: s.profit >= 0 ? '#15803d' : '#b91c1c' }}>{s.profit.toLocaleString('en-PK', { maximumFractionDigits: 2 })}</td>
                        </tr>
                        {isOpen && (
                          <tr className="prd-open">
                            <td colSpan={14}>
                              <div className="prd-moves">
                                <div className="prd-mv prd-mv-head">
                                  <span>Date</span><span>Type</span><span>Reference</span>{showShop && <span>Franchise</span>}
                                  <span className="n">Qty</span><span className="n">Price</span><span className="n">Balance</span>
                                </div>
                                <div className="prd-mv prd-mv-edge">
                                  <span className="span-all">Opening stock on {ran.start}</span><span className="n"><b>{fmtQty(s.opening)}</b></span>
                                </div>
                                {r.movements.length === 0 && <div className="prd-empty">No stock movement in this date range.</div>}
                                {r.movements.map((m, i) => (
                                  <div key={i} className="prd-mv-item">
                                    <div className="prd-mv">
                                      <span className="nowrap">{fmtDate(m.date)}</span>
                                      <span><span className="prd-badge" style={{ background: TYPE[m.type].bg, color: TYPE[m.type].fg }}>{TYPE[m.type].label}</span></span>
                                      <span className="nowrap">{m.link ? <Link href={m.link}>{m.reference}</Link> : m.reference}</span>
                                      {showShop && <span>{m.shopName}</span>}
                                      <span className="n" style={{ fontWeight: 700, color: m.qty >= 0 ? '#15803d' : '#b91c1c' }}>{m.qty >= 0 ? '+' : ''}{fmtQty(m.qty)}</span>
                                      <span className="n">{m.price ? m.price.toFixed(2) : '—'}</span>
                                      <span className="n"><b>{fmtQty(m.balance ?? 0)}</b></span>
                                    </div>
                                    <div className={`prd-detail${m.type === 'exchange_in' || m.type === 'exchange_out' ? ' exch' : ''}`}>
                                      <b>{m.party}</b>{m.detail ? <> — {m.detail}</> : null}
                                    </div>
                                  </div>
                                ))}
                                <div className="prd-mv prd-mv-edge">
                                  <span className="span-all"><b>Left in stock on {ran.end}</b> <span style={{ color: '#6b7280' }}>(stock right now: {fmtQty(r.stock.currentNow)})</span></span>
                                  <span className="n"><b>{fmtQty(s.left)}</b></span>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ fontWeight: 700, background: '#f1f5f9' }}>
                    <td className="no-print"></td>
                    <td colSpan={3} style={{ textAlign: 'left' }}>Total ({rows.length} product{rows.length === 1 ? '' : 's'})</td>
                    <td style={num}>{fmtQty(total.opening)}</td>
                    <td style={num}>{q1(total.bought) ? `+${fmtQty(total.bought)}` : '0'}</td>
                    <td style={num}>{q1(total.sold) ? `−${fmtQty(total.sold)}` : '0'}</td>
                    <td style={num}>{total.refunded ? `+${fmtQty(total.refunded)}` : '0'}</td>
                    <td style={num}>{total.exchIn ? `+${fmtQty(total.exchIn)}` : '0'}</td>
                    <td style={num}>{total.exchOut ? `−${fmtQty(total.exchOut)}` : '0'}</td>
                    <td style={num}>{q1(total.damaged) ? `−${fmtQty(total.damaged)}` : '0'}</td>
                    <td style={num}>{fmtQty(total.left)}</td>
                    <td style={num}>{total.sales.toLocaleString('en-PK', { maximumFractionDigits: 2 })}</td>
                    <td style={num}>{total.profit.toLocaleString('en-PK', { maximumFractionDigits: 2 })}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
