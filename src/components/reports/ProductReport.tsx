'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import FetchProduct from '../Product/actions/FetchProduct'
import { FetchProductReport, FetchReportShops, ProductReport as Report, ReportShop, MovementType } from './actions/FetchProductReport'
import { localDateString } from '@/lib/dateTime'

type P = { product_id: number; product_code: string; product_name: string; barcode: string; sku: string | null; category: string }

const TYPE: Record<MovementType, { label: string; bg: string; fg: string }> = {
  purchase: { label: 'Purchase', bg: '#dcfce7', fg: '#166534' },
  sale: { label: 'Sale', bg: '#dbeafe', fg: '#1e40af' },
  refund: { label: 'Refund', bg: '#fef3c7', fg: '#92400e' },
  exchange_in: { label: 'Exchange in', bg: '#ede9fe', fg: '#5b21b6' },
  exchange_out: { label: 'Exchange out', bg: '#ede9fe', fg: '#5b21b6' },
  damage: { label: 'Damage', bg: '#fee2e2', fg: '#991b1b' },
  arrived_damaged: { label: 'Arrived damaged', bg: '#fee2e2', fg: '#991b1b' },
  transfer_out: { label: 'Transfer out', bg: '#f3f4f6', fg: '#374151' },
}

export default function ProductReport({ currency, isSuperAdmin, company }: { currency: string; isSuperAdmin: boolean; company: string }) {
  const [products, setProducts] = useState<P[]>([])
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [showList, setShowList] = useState(false)
  const [picked, setPicked] = useState<P | null>(null)
  const [shops, setShops] = useState<ReportShop[]>([])
  const [shopId, setShopId] = useState<number | ''>('')
  const first = localDateString(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [startDate, setStartDate] = useState(first)
  const [endDate, setEndDate] = useState(localDateString())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<Report | null>(null)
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

  const categories = useMemo(() => Array.from(new Set(products.map(p => p.category))).sort(), [products])
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    return products
      .filter(p => !category || p.category === category)
      .filter(p => !q || p.product_name.toLowerCase().includes(q) || p.product_code.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))
      .slice(0, 12)
  }, [products, query, category])

  const pick = (p: P) => { setPicked(p); setQuery(`${p.product_name} · ${p.product_code}`); setShowList(false); setReport(null); setError('') }

  // A barcode scanner types the code and presses Enter — select the exact match.
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const q = query.trim().toLowerCase()
    const exact = products.find(p => p.barcode.toLowerCase() === q || p.product_code.toLowerCase() === q || (p.sku || '').toLowerCase() === q)
    if (exact) pick(exact)
    else if (matches.length === 1) pick(matches[0])
  }

  const generate = async () => {
    if (!picked) { setError('Choose a product first.'); return }
    setLoading(true); setError('')
    const res = await FetchProductReport(picked.product_id, startDate, endDate, shopId || null)
    setLoading(false)
    if (res.success) setReport(res.report)
    else { setReport(null); setError(res.message) }
  }

  const print = () => {
    const el = document.getElementById('product-rpt-print')
    if (!el) return
    const w = window.open('', '_blank', 'width=1000,height=800')
    w?.document.write(`<html><head><title>Product Report</title><style>
      body{font-family:Arial,sans-serif;padding:20px;color:#111;font-size:12px}
      table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:5px;text-align:left}
      th{background:#f1f5f9}.kpis{display:flex;flex-wrap:wrap;gap:6px}.kpi{border:1px solid #ddd;padding:6px 10px;border-radius:4px}
      .no-print{display:none!important}a{color:#111;text-decoration:none}img{max-width:90px}
    </style></head><body><h2>${company || ''} — Product Report</h2>${el.innerHTML}</body></html>`)
    w?.document.close(); w?.focus(); setTimeout(() => w?.print(), 300)
  }

  const fmt = (n: number) => `${currency} ${n.toLocaleString('en-PK', { maximumFractionDigits: 2 })}`
  const s = report?.stock
  const fmtQty = (n: number) => Number(n.toFixed(1)).toString()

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
            <label>Product — type name / code or scan barcode</label>
            <input className="rpt-input" value={query} placeholder="Search or scan…" autoComplete="off"
              onChange={e => { setQuery(e.target.value); setPicked(null); setShowList(true) }}
              onFocus={() => setShowList(true)} onKeyDown={onKey} />
            {showList && !picked && matches.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #d1d5db', borderRadius: 6, zIndex: 20, maxHeight: 300, overflowY: 'auto', boxShadow: '0 6px 18px rgba(0,0,0,.12)' }}>
                {matches.map(p => (
                  <div key={p.product_id} onMouseDown={e => { e.preventDefault(); pick(p) }}
                    style={{ padding: '7px 10px', cursor: 'pointer', borderBottom: '1px solid #f3f4f6', fontSize: 13 }}
                    onMouseEnter={e => (e.currentTarget.style.background = '#eef2ff')} onMouseLeave={e => (e.currentTarget.style.background = '')}>
                    <div style={{ fontWeight: 600 }}>{p.product_name}</div>
                    <div style={{ fontSize: 11, color: '#6b7280' }}>{p.product_code}{p.barcode ? ` · ${p.barcode}` : ''} · {p.category}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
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
        {error && <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{error}</div>}
      </div>

      {report && (
        <div className="rpt-actions no-print">
          <button className="rpt-btn rpt-btn-print" onClick={print}><i className="fa fa-print" style={{ marginRight: 6 }} />Print</button>
          <span style={{ marginLeft: 'auto', color: '#6b7280', fontSize: 12 }}>{report.scopeLabel} · {startDate} → {endDate}</span>
        </div>
      )}

      <div className="rpt-body">
        {!report ? (
          <div className="rpt-empty"><i className="fa fa-cube" />{loading ? 'Loading…' : 'Pick a product and a date range, then click Generate.'}</div>
        ) : (
          <div id="product-rpt-print">
            <p style={{ fontSize: 12, color: '#6b7280', margin: '0 0 10px' }}>{report.scopeLabel} · {startDate} to {endDate}</p>

            {/* Product details */}
            <div style={{ display: 'flex', gap: 16, background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 10, padding: 14, marginBottom: 16 }}>
              <div style={{ width: 96, height: 96, flexShrink: 0, borderRadius: 8, background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                {report.product.image ? <img src={report.product.image} alt="" style={{ maxWidth: '100%', maxHeight: '100%' }} /> : <i className="fa fa-cube" style={{ fontSize: 30, color: '#9ca3af' }} />}
              </div>
              <div style={{ fontSize: 13, flex: 1 }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: '#1a1a2e' }}>{report.product.product_name}</div>
                <div style={{ color: '#4b5563', margin: '4px 0 8px' }}>
                  Code <b>{report.product.product_code}</b>
                  {report.product.barcode && <> · Barcode <b>{report.product.barcode}</b></>}
                  {report.product.sku && <> · SKU <b>{report.product.sku}</b></>}
                  {' '}· Category <b>{report.product.category}</b> · Unit <b>{report.product.unit}</b>
                  {report.product.packet_size > 0 && <> · Packet of <b>{report.product.packet_size}</b></>}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  {report.product.attributes.map((a, i) => (
                    <span key={i} style={{ background: '#ede9fe', color: '#5b21b6', borderRadius: 4, padding: '2px 8px', fontSize: 12 }}>{a.name}: {a.value}</span>
                  ))}
                  <span style={{ color: '#6b7280', fontSize: 12 }}>
                    {report.product.buying_price != null && <>Buy {report.product.buying_price} · </>}
                    {report.product.selling_price != null && <>Sell {report.product.selling_price} · </>}
                    Tax {report.product.tax}
                  </span>
                </div>
              </div>
            </div>

            {/* Stock */}
            <div className="kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10, marginBottom: 10 }}>
              {[
                ['Opening stock', fmtQty(s!.opening), '#1a1a2e'],
                ['Purchased', `+${fmtQty(s!.purchased - s!.arrivedDamaged)}`, '#15803d'],
                ['Sold', `−${fmtQty(s!.sold)}`, '#b91c1c'],
                ['Returned', `+${fmtQty(s!.refundedIn + s!.exchangedIn)}`, '#15803d'],
                ['Exchanged out', `−${fmtQty(s!.exchangedOut)}`, '#b91c1c'],
                ['Damaged / transfer', `−${fmtQty(s!.damaged + s!.transferredOut)}`, '#b91c1c'],
              ].map(([label, val, color]) => (
                <div key={label} className="kpi" style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: .3 }}>{label}</div>
                  <div style={{ fontSize: 22, fontWeight: 700, color }}>{val}</div>
                </div>
              ))}
              <div className="kpi" style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 8, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, color: '#4338ca', textTransform: 'uppercase', letterSpacing: .3 }}>Left in stock</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: '#4338ca' }}>{fmtQty(s!.closing)}</div>
              </div>
            </div>
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 14 }}>
              Stock right now: <b>{fmtQty(s!.currentNow)}</b>
              {s!.arrivedDamaged > 0 && <> · {fmtQty(s!.arrivedDamaged)} arrived damaged from the supplier (not added to stock)</>}
              {s!.opening < 0 && <span style={{ color: '#b45309' }}> · Opening stock below zero usually means stock was edited by hand at some point.</span>}
            </div>

            {/* Money */}
            <div className="kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10, marginBottom: 18 }}>
              {[
                ['Sales value', fmt(report.money.salesValue), '#1a1a2e'],
                ['Refunded', fmt(report.money.refundValue), '#b91c1c'],
                ['Purchase cost', fmt(report.money.purchaseCost), '#1a1a2e'],
                ['Profit on sold', fmt(report.money.profit), report.money.profit >= 0 ? '#15803d' : '#b91c1c'],
              ].map(([label, val, color]) => (
                <div key={label} className="kpi" style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 12px', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span style={{ color: '#4b5563' }}>{label}</span><b style={{ color }}>{val}</b>
                </div>
              ))}
            </div>

            {/* Movement history */}
            <div className="rpt-sub">Movement history</div>
            <div className="rpt-table-wrap">
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Date</th><th>Type</th><th>Reference</th><th>Customer / supplier</th>
                    {isSuperAdmin && !shopId && <th>Franchise</th>}
                    <th>Qty</th><th>Price</th><th>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ background: '#f8fafc' }}>
                    <td colSpan={isSuperAdmin && !shopId ? 7 : 6} style={{ textAlign: 'left', color: '#6b7280' }}>Opening stock on {startDate}</td>
                    <td style={{ fontWeight: 700 }}>{fmtQty(s!.opening)}</td>
                  </tr>
                  {report.movements.length === 0 ? (
                    <tr><td colSpan={isSuperAdmin && !shopId ? 8 : 7} style={{ color: '#6b7280' }}>No stock movement in this date range.</td></tr>
                  ) : report.movements.map((m, i) => (
                    <tr key={i}>
                      <td style={{ whiteSpace: 'nowrap' }}>{new Date(m.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                      <td><span style={{ background: TYPE[m.type].bg, color: TYPE[m.type].fg, borderRadius: 4, padding: '2px 8px', fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}>{TYPE[m.type].label}</span></td>
                      <td>{m.link ? <Link href={m.link}>{m.reference}</Link> : m.reference}</td>
                      <td style={{ fontSize: 12, textAlign: 'left' }}>{m.party}</td>
                      {isSuperAdmin && !shopId && <td style={{ fontSize: 12 }}>{m.shopName}</td>}
                      <td style={{ fontWeight: 700, color: m.qty >= 0 ? '#15803d' : '#b91c1c' }}>{m.qty >= 0 ? '+' : ''}{fmtQty(m.qty)}</td>
                      <td>{m.price ? m.price.toFixed(2) : '—'}</td>
                      <td style={{ fontWeight: 700 }}>{fmtQty(m.balance ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={isSuperAdmin && !shopId ? 7 : 6} style={{ textAlign: 'left' }}>Left in stock on {endDate}</td>
                    <td>{fmtQty(s!.closing)}</td>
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
