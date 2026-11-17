'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { FetchReturnHistory, ReturnHistory as History } from './actions/FetchReturnHistory'
import { localDateString } from '@/lib/dateTime'

export default function ReturnHistory({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [startDate, setStartDate] = useState(localDateString(new Date(new Date().getFullYear(), new Date().getMonth(), 1)))
  const [endDate, setEndDate] = useState(localDateString())
  const [type, setType] = useState<'all' | 'refund' | 'exchange'>('all')
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<History | null>(null)

  const load = async () => {
    setLoading(true)
    setData(await FetchReturnHistory(startDate, endDate, type))
    setLoading(false)
  }

  const print = () => {
    const el = document.getElementById('return-history-print')
    if (!el) return
    const w = window.open('', '_blank', 'width=1000,height=800')
    w?.document.write(`<html><head><title>Returns &amp; Exchanges</title><style>
      body{font-family:Arial,sans-serif;padding:20px;font-size:12px}table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #ddd;padding:5px;text-align:left;vertical-align:top}th{background:#f1f5f9}
      a{color:#111;text-decoration:none}.kpis{display:flex;gap:8px;margin-bottom:10px}.kpi{border:1px solid #ddd;padding:6px 10px}
    </style></head><body><h2>Returns &amp; exchanges — ${startDate} to ${endDate}</h2>${el.innerHTML}</body></html>`)
    w?.document.close(); w?.focus(); setTimeout(() => w?.print(), 300)
  }

  const t = data?.totals
  const cols = isSuperAdmin ? 10 : 9
  const itemList = (list: { name: string; qty: number }[]) => list.map((i, k) => <div key={k}>{i.name} ×{Number(i.qty.toFixed(1))}</div>)

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="col-md-12" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label style={{ fontSize: 12, display: 'block' }}>From</label>
            <input type="date" className="form-control input-sm" value={startDate} onChange={e => setStartDate(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 12, display: 'block' }}>To</label>
            <input type="date" className="form-control input-sm" value={endDate} onChange={e => setEndDate(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 12, display: 'block' }}>Type</label>
            <select className="form-control input-sm" value={type} onChange={e => setType(e.target.value as any)}>
              <option value="all">All</option>
              <option value="refund">Refunds</option>
              <option value="exchange">Exchanges</option>
            </select>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={load} disabled={loading}>
            {loading ? <><i className="fa fa-spinner fa-spin" /> Loading…</> : <><i className="fa fa-search" /> Show</>}
          </button>
          {data && data.rows.length > 0 && (
            <button type="button" className="btn btn-default btn-sm" onClick={print}><i className="fa fa-print" /> Print</button>
          )}
        </div>
      </div>

      {!data ? (
        <p className="text-muted" style={{ padding: '20px 0' }}>Choose a date range and click Show.</p>
      ) : (
        <div id="return-history-print">
          <div className="kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 10, marginBottom: 14 }}>
            {[
              ['Refunds', `${t!.refunds} · ${Number(t!.refundPcs.toFixed(1))} pcs`, '#1a1a2e'],
              ['Money refunded', `Rs ${t!.refunded.toLocaleString('en-PK')}`, '#b91c1c'],
              ['Exchanges', `${t!.exchanges} · ${Number(t!.exchangePcs.toFixed(1))} pcs`, '#1a1a2e'],
              ['Exchange difference', `Rs ${t!.exchangeDiff >= 0 ? '+' : ''}${t!.exchangeDiff.toLocaleString('en-PK')}`, '#5b21b6'],
            ].map(([label, val, color]) => (
              <div key={label} className="kpi" style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: '8px 12px' }}>
                <div style={{ fontSize: 11, color: '#6b7280' }}>{label}</div>
                <div style={{ fontSize: 18, fontWeight: 700, color }}>{val}</div>
              </div>
            ))}
          </div>

          <table className="table table-bordered table-hover">
            <thead>
              <tr>
                <th>#</th><th>Date</th><th>Return No</th><th>Type</th><th>Invoice</th>
                {isSuperAdmin && <th>Franchise</th>}
                <th>Returned item</th><th>Given instead / method</th><th>Amount</th><th>By</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr><td colSpan={cols} style={{ textAlign: 'center', color: '#aaa', padding: '30px 0' }}>No refunds or exchanges in this date range</td></tr>
              ) : data.rows.map((r, i) => (
                <tr key={r.return_id}>
                  <td>{i + 1}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{new Date(r.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                  <td>{r.return_no}</td>
                  <td>
                    <span className={`label ${r.type === 'refund' ? 'label-danger' : 'label-info'}`}>{r.type === 'refund' ? 'Refund' : 'Exchange'}</span>
                  </td>
                  <td><Link href={`/dashboard/order-process/invoice/${r.order_id}?isOrder=true`}>{r.invoice}</Link><div style={{ fontSize: 11, color: '#888' }}>{r.customer}</div></td>
                  {isSuperAdmin && <td style={{ fontSize: 12 }}>{r.shop}</td>}
                  <td style={{ fontSize: 12 }}>{itemList(r.returned)}</td>
                  <td style={{ fontSize: 12 }}>{r.type === 'refund' ? <span style={{ color: '#888' }}>— {r.method}{r.discount > 0 && <div>Sale discount −{r.discount.toFixed(2)}</div>}</span> : <>{itemList(r.given)}{r.discount > 0 && <div style={{ color: '#888' }}>Discount −{r.discount.toFixed(2)}</div>}</>}</td>
                  <td style={{ fontWeight: 700, color: r.type === 'refund' ? '#b91c1c' : '#5b21b6', whiteSpace: 'nowrap' }}>
                    {r.type === 'exchange' && r.amount > 0 ? '+' : ''}{r.amount.toFixed(2)}
                  </td>
                  <td style={{ fontSize: 12 }}>{r.processed_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
