'use client'

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { FetchDues, FetchDueDetail } from './actions/DueActions'
import type { DueDetail, DueKind, DueRow } from './actions/DueActions'
import DuePaymentModal from './DuePaymentModal'
import DuesPDF from './DuesPDF'
import { FetchReportShops } from '../reports/actions/FetchProductReport'
import type { ReportShop } from '../reports/actions/FetchProductReport'
import { GetBusinessProfile } from '../settings/actions/GetBusinessProfile'
import { fetchCurrency } from '../settings/actions/fetchCurrency'
import { downloadXlsx, Cell } from '@/lib/xlsxWriter'
import PdfButton from '../shared/PdfButton'

const money = (n: number) => n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const linkOf = (r: DueRow) => r.kind === 'customer' ? `/dashboard/order-process/invoice/${r.id}?isOrder=false` : `/dashboard/manage-purchase/invoice/${r.id}`

type Show = 'open' | 'settled' | 'all'

/** What customers still owe the shop, and what the shop still owes suppliers. */
export default function Dues() {
  const { data: session } = useSession()
  const isSuperAdmin = Boolean((session?.user as any)?.is_super_admin)

  const [kind, setKind] = useState<DueKind>('customer')
  const [show, setShow] = useState<Show>('open')
  const [shopId, setShopId] = useState<number | ''>('')
  const [shops, setShops] = useState<ReportShop[]>([])
  const [currency, setCurrency] = useState('Rs')
  const [company, setCompany] = useState('')

  const [rows, setRows] = useState<DueRow[]>([])
  const [meta, setMeta] = useState({ scopeLabel: '', canReceive: false })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const q = useDeferredValue(search).trim().toLowerCase()
  const [party, setParty] = useState<string | null>(null)   // party key filter
  const [open, setOpen] = useState<Record<string, DueDetail | 'loading'>>({})
  const [paying, setPaying] = useState<DueRow | null>(null)

  const load = async (k = kind, s = show, shop = shopId) => {
    setLoading(true); setError('')
    const res = await FetchDues(k, s, shop || null)
    setLoading(false)
    if (!res.success) { setError(res.message); setRows([]); return }
    setRows(res.rows)
    setMeta({ scopeLabel: res.scopeLabel, canReceive: res.canReceive })
    setOpen({})
  }

  useEffect(() => {
    GetBusinessProfile().then(p => setCompany(p?.company_name || '')).catch(() => {})
    fetchCurrency().then(c => setCurrency(c?.currency || 'Rs')).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (isSuperAdmin) FetchReportShops().then(setShops).catch(() => setShops([])) }, [isSuperAdmin])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setParty(null); load(kind, show, shopId) }, [kind, show, shopId])

  const isCustomer = kind === 'customer'
  const partyKey = (r: DueRow) => `${r.shop_id}:${r.party_id}:${r.party_name}`
  const matches = (r: DueRow) => !q || r.party_name.toLowerCase().includes(q) || r.party_phone.toLowerCase().includes(q) || r.number.toLowerCase().includes(q)
  const searched = useMemo(() => rows.filter(matches), [rows, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => party ? searched.filter(r => partyKey(r) === party) : searched, [searched, party])

  const parties = useMemo(() => {
    const m = new Map<string, { key: string; name: string; phone: string; shop: string; count: number; due: number; total: number; oldest: string }>()
    for (const r of searched) {
      const k = partyKey(r)
      const p = m.get(k) ?? { key: k, name: r.party_name, phone: r.party_phone, shop: r.shop_name, count: 0, due: 0, total: 0, oldest: r.date }
      p.count++; p.due += r.due; p.total += r.total
      if (r.due > 0 && r.date < p.oldest) p.oldest = r.date
      m.set(k, p)
    }
    return Array.from(m.values()).sort((a, b) => b.due - a.due)
  }, [searched])

  const totalDue = shown.reduce((s, r) => s + r.due, 0)
  const openRows = shown.filter(r => r.due > 0)
  const oldest = openRows.reduce<string | null>((o, r) => (!o || r.date < o ? r.date : o), null)
  const over30 = openRows.filter(r => daysSince(r.date) > 30).reduce((s, r) => s + r.due, 0)
  const showShop = isSuperAdmin && !shopId
  const partyName = party ? parties.find(p => p.key === party)?.name : null

  const toggle = async (r: DueRow) => {
    const k = `${r.kind}:${r.id}`
    if (open[k]) { const n = { ...open }; delete n[k]; setOpen(n); return }
    setOpen(o => ({ ...o, [k]: 'loading' }))
    const d = await FetchDueDetail(r.kind, r.id)
    setOpen(o => d ? ({ ...o, [k]: d }) : (() => { const n = { ...o }; delete n[k]; return n })())
  }

  const title = isCustomer ? 'Customers owe you' : 'You owe suppliers'
  const fileBase = `${isCustomer ? 'customer' : 'supplier'}-dues-${new Date().toISOString().slice(0, 10)}`

  const exportExcel = () => {
    const list: Cell[][] = [['Date', isCustomer ? 'Invoice' : 'Purchase', isCustomer ? 'Customer' : 'Supplier', 'Phone', ...(showShop ? ['Franchise'] : []),
      `Total (${currency})`, 'Paid at the time', 'Paid later', 'Off by returns', `Due (${currency})`, 'Days'],
      ...shown.map(r => [fmtDate(r.date), r.number, r.party_name, r.party_phone, ...(showShop ? [r.shop_name] : []),
        r.total, r.paid_at_start, r.received_later, r.taken_off_by_returns, r.due, r.due > 0 ? daysSince(r.date) : '']),
      ['', 'Total', '', '', ...(showShop ? [''] : []), '', '', '', '', Math.round(totalDue * 100) / 100]]
    const bySheet: Cell[][] = [[isCustomer ? 'Customer' : 'Supplier', 'Phone', ...(showShop ? ['Franchise'] : []), 'Invoices', `Due (${currency})`, 'Oldest'],
      ...parties.map(p => [p.name, p.phone, ...(showShop ? [p.shop] : []), p.count, Math.round(p.due * 100) / 100, p.due > 0 ? fmtDate(p.oldest) : '']),
      [], [`${company} — ${title} — ${meta.scopeLabel}`]]
    downloadXlsx(`${fileBase}.xlsx`, [
      { name: isCustomer ? 'Invoices' : 'Purchases', rows: list, widths: [13, 20, 28, 14, ...(showShop ? [18] : []), 12, 14, 12, 13, 12, 7] },
      { name: isCustomer ? 'By customer' : 'By supplier', rows: bySheet, widths: [30, 14, ...(showShop ? [18] : []), 10, 14, 13] },
    ])
  }

  const print = () => {
    const el = document.getElementById('dues-print')
    if (!el) return
    const w = window.open('', '_blank', 'width=1000,height=800')
    w?.document.write(`<html><head><title>${title}</title><style>
      body{font-family:Arial,sans-serif;padding:20px;color:#111;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-bottom:12px}th,td{border:1px solid #ddd;padding:5px 6px;text-align:left}
      th{background:#f1f5f9}.r{text-align:right}.no-print{display:none!important}a{color:#111;text-decoration:none}
    </style></head><body><h2>${company || ''} — ${title}</h2>
      <p>${meta.scopeLabel}${partyName ? ` · ${partyName}` : ''}${q ? ` · Search: ${q}` : ''} · ${new Date().toLocaleString()}</p>${el.innerHTML}</body></html>`)
    w?.document.close(); w?.focus(); setTimeout(() => w?.print(), 300)
  }

  const card: React.CSSProperties = { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, marginBottom: 16 }
  const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: .4, marginBottom: 4, display: 'block' }
  const tab = (on: boolean, color: string): React.CSSProperties => ({
    border: `2px solid ${on ? color : '#e5e7eb'}`, background: on ? color : '#fff', color: on ? '#fff' : '#374151',
    borderRadius: 8, padding: '9px 18px', fontWeight: 700, fontSize: 14, cursor: 'pointer',
  })
  const accent = isCustomer ? '#15803d' : '#1d4ed8'

  return (
    <section className="content" style={{ padding: 16 }}>
      <style>{`.due-table th,.due-table td{text-align:left;vertical-align:middle}.due-table .r{text-align:right}`}</style>
      <h3 style={{ margin: '0 0 14px', fontWeight: 700 }}><i className="fa fa-balance-scale" style={{ marginRight: 8 }} />Dues</h3>

      <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }} className="no-print">
        <button type="button" style={tab(isCustomer, '#15803d')} onClick={() => setKind('customer')}>
          <i className="fa fa-arrow-down" /> Customers owe you
        </button>
        <button type="button" style={tab(!isCustomer, '#1d4ed8')} onClick={() => setKind('supplier')}>
          <i className="fa fa-arrow-up" /> You owe suppliers
        </button>
      </div>

      <div style={card} className="no-print">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
          {isSuperAdmin && (
            <div><span style={label}>Franchise</span>
              <select className="form-control" value={shopId} onChange={e => setShopId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">All franchises</option>
                {shops.map(s => <option key={s.shop_id} value={s.shop_id}>{s.shop_name}</option>)}
              </select></div>
          )}
          <div><span style={label}>Show</span>
            <select className="form-control" value={show} onChange={e => setShow(e.target.value as Show)}>
              <option value="open">Still due</option>
              <option value="settled">Cleared (paid off)</option>
              <option value="all">All part-paid</option>
            </select></div>
          <div style={{ flex: 1, minWidth: 220 }}><span style={label}>Search</span>
            <input className="form-control" value={search} placeholder={isCustomer ? 'Customer, phone, invoice no…' : 'Supplier, phone, purchase no…'} onChange={e => setSearch(e.target.value)} /></div>
          <button className="btn btn-default" onClick={() => load()} disabled={loading} style={{ height: 34 }}><i className="fa fa-refresh" /> Refresh</button>
          <div style={{ display: 'flex', gap: 6 }}>
            <PdfButton className="btn btn-danger" label="PDF" fileName={`${fileBase}.pdf`}
              make={() => <DuesPDF rows={shown} kind={kind} company={company} scopeLabel={meta.scopeLabel} filter={[partyName, q && `Search: ${q}`, show === 'settled' ? 'Cleared' : show === 'all' ? 'All part-paid' : ''].filter(Boolean).join(' · ')} currency={currency} showShop={showShop} />} />
            <button className="btn btn-success" onClick={exportExcel}><i className="fa fa-file-excel-o" /> Excel</button>
            <button className="btn btn-info" onClick={print}><i className="fa fa-print" /> Print</button>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      <div id="dues-print">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12, marginBottom: 16 }}>
          {[
            [isCustomer ? 'Total to receive' : 'Total to pay', `${currency} ${money(totalDue)}`, isCustomer ? '#15803d' : '#1d4ed8'],
            [isCustomer ? 'Customers' : 'Suppliers', String(party ? 1 : parties.filter(p => p.due > 0 || show !== 'open').length), '#1a1a2e'],
            [isCustomer ? 'Invoices with a due' : 'Purchases with a due', String(openRows.length), '#1a1a2e'],
            ['Older than 30 days', `${currency} ${money(over30)}`, over30 > 0 ? '#b91c1c' : '#64748b'],
            ['Oldest due', oldest ? `${daysSince(oldest)} days` : '—', '#b45309'],
          ].map(([l, v, c]) => (
            <div key={l} style={{ ...card, marginBottom: 0, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: .3 }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: c }}>{v}</div>
            </div>
          ))}
        </div>

        {parties.length > 0 && (
          <div style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <b>By {isCustomer ? 'customer' : 'supplier'} <span style={{ fontWeight: 400, color: '#6b7280', fontSize: 12 }}>· click one to see only theirs</span></b>
              {party && <button className="btn btn-default btn-xs no-print" onClick={() => setParty(null)}>Show everyone</button>}
            </div>
            <div style={{ maxHeight: 300, overflowY: 'auto' }}>
              <table className="table table-condensed due-table" style={{ marginBottom: 0 }}>
                <thead><tr>
                  <th>{isCustomer ? 'Customer' : 'Supplier'}</th><th>Phone</th>{showShop && <th>Franchise</th>}
                  <th className="r" style={{ textAlign: 'right' }}>{isCustomer ? 'Invoices' : 'Purchases'}</th>
                  <th className="r" style={{ textAlign: 'right' }}>Due</th><th>Oldest</th>
                </tr></thead>
                <tbody>
                  {parties.map(p => (
                    <tr key={p.key} style={{ cursor: 'pointer', background: party === p.key ? '#f0f9ff' : undefined }} onClick={() => setParty(party === p.key ? null : p.key)}>
                      <td style={{ fontWeight: 600 }}>{p.name}</td>
                      <td>{p.phone || '—'}</td>
                      {showShop && <td>{p.shop}</td>}
                      <td className="r" style={{ textAlign: 'right' }}>{p.count}</td>
                      <td className="r" style={{ textAlign: 'right', fontWeight: 800, color: p.due > 0 ? '#b45309' : '#15803d' }}>{p.due > 0 ? `${currency} ${money(p.due)}` : 'Cleared'}</td>
                      <td style={{ color: '#6b7280' }}>{p.due > 0 ? `${fmtDate(p.oldest)} · ${daysSince(p.oldest)}d` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
          <div style={{ padding: '10px 14px', borderBottom: '1px solid #e5e7eb', fontWeight: 700 }}>
            {isCustomer ? 'Invoices' : 'Purchases'}{partyName ? ` — ${partyName}` : ''}
          </div>
          <table className="table due-table" style={{ marginBottom: 0, minWidth: 900 }}>
            <thead style={{ background: '#f1f5f9' }}>
              <tr>
                <th style={{ width: 105 }}>Date</th>
                <th>{isCustomer ? 'Invoice' : 'Purchase'}</th>
                <th>{isCustomer ? 'Customer' : 'Supplier'}</th>
                {showShop && <th>Franchise</th>}
                <th className="r" style={{ textAlign: 'right' }}>Total</th>
                <th className="r" style={{ textAlign: 'right' }}>Paid</th>
                <th className="r" style={{ textAlign: 'right' }}>Due</th>
                <th>Age</th>
                <th className="no-print" style={{ width: 170 }}></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24 }}>Loading…</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 28, color: '#6b7280' }}>
                  {rows.length > 0 ? 'Nothing matches this search.'
                    : show === 'open'
                      ? (isCustomer ? 'No customer owes anything right now. Part-paid sales from the till show up here.' : 'You don’t owe any supplier right now. Part-paid purchases show up here.')
                      : 'Nothing here yet.'}
                </td></tr>
              ) : shown.map(r => {
                const k = `${r.kind}:${r.id}`
                const d = open[k]
                const paid = r.paid_at_start + r.received_later
                const age = daysSince(r.date)
                return (
                  <React.Fragment key={k}>
                    <tr>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</td>
                      <td><Link href={linkOf(r)} style={{ fontWeight: 600 }}>{r.number}</Link>
                        {r.status !== 'Completed' && r.status !== 'Active' && <span style={{ marginLeft: 6, fontSize: 10.5, color: '#6b7280', border: '1px solid #ddd', borderRadius: 8, padding: '0 6px' }}>{r.status}</span>}
                      </td>
                      <td>{r.party_name}{r.party_phone && <div style={{ fontSize: 11, color: '#6b7280' }}>{r.party_phone}</div>}</td>
                      {showShop && <td>{r.shop_name}</td>}
                      <td className="r" style={{ textAlign: 'right' }}>{money(r.total)}</td>
                      <td className="r" style={{ textAlign: 'right' }}>{money(paid)}
                        {r.taken_off_by_returns > 0 && <div style={{ fontSize: 10.5, color: '#6b7280' }}>+{money(r.taken_off_by_returns)} by returns</div>}
                      </td>
                      <td className="r" style={{ textAlign: 'right', fontWeight: 800, color: r.due > 0 ? '#b45309' : '#15803d', whiteSpace: 'nowrap' }}>
                        {r.due > 0 ? money(r.due) : 'Cleared'}
                      </td>
                      <td style={{ color: r.due > 0 && age > 30 ? '#b91c1c' : '#6b7280', whiteSpace: 'nowrap' }}>{r.due > 0 ? `${age} days` : '—'}</td>
                      <td className="no-print" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <button className="btn btn-default btn-xs" onClick={() => toggle(r)} title="Payment history">
                          <i className={`fa ${d ? 'fa-chevron-up' : 'fa-history'}`} /> History
                        </button>{' '}
                        {meta.canReceive && r.due > 0 && (
                          <button className={`btn btn-xs ${isCustomer ? 'btn-success' : 'btn-primary'}`} onClick={() => setPaying(r)}>
                            <i className={`fa ${isCustomer ? 'fa-download' : 'fa-upload'}`} /> {isCustomer ? 'Receive' : 'Pay'}
                          </button>
                        )}
                      </td>
                    </tr>
                    {d && (
                      <tr className="no-print">
                        <td colSpan={9} style={{ background: '#f8fafc', padding: '8px 16px' }}>
                          {d === 'loading' ? 'Loading…' : (
                            <table className="table table-condensed due-table" style={{ marginBottom: 0, background: 'transparent', fontSize: 12 }}>
                              <tbody>
                                <tr style={{ color: '#374151' }}>
                                  <td style={{ width: 170 }}>{fmtDate(r.date)}</td>
                                  <td>{isCustomer ? 'Paid at sale' : 'Paid at purchase'}</td><td></td><td></td>
                                  <td className="r" style={{ textAlign: 'right', fontWeight: 700 }}>{money(r.paid_at_start)}</td>
                                </tr>
                                {d.entries.map(e => (
                                  <tr key={e.payment_id} style={{ color: e.entry_type === 'return' ? '#6b7280' : '#374151' }}>
                                    <td>{new Date(e.paid_at).toLocaleString()}</td>
                                    <td>{e.method_label}{e.payment_account_label ? ` · ${e.payment_account_label}` : ''}</td>
                                    <td>{[e.reference, e.note].filter(Boolean).join(' · ')}</td>
                                    <td>{e.created_by}</td>
                                    <td className="r" style={{ textAlign: 'right', fontWeight: 700 }}>{e.entry_type === 'return' ? 'off due ' : ''}{money(e.amount)}</td>
                                  </tr>
                                ))}
                                {d.entries.length === 0 && <tr><td colSpan={5} style={{ color: '#6b7280' }}>No payments since.</td></tr>}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
            {shown.length > 0 && (
              <tfoot>
                <tr style={{ fontWeight: 800, background: '#f8fafc' }}>
                  <td colSpan={showShop ? 6 : 5}>Total ({shown.length})</td>
                  <td className="r" style={{ textAlign: 'right', color: accent }}>{currency} {money(totalDue)}</td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {paying && (
        <DuePaymentModal kind={paying.kind} id={paying.id} number={paying.number} partyName={paying.party_name} due={paying.due} currency={currency}
          onClose={() => setPaying(null)} onDone={() => { setPaying(null); load() }} />
      )}
    </section>
  )
}
