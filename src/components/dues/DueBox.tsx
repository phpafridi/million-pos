'use client'

import React, { useEffect, useState } from 'react'
import { FetchDueDetail } from './actions/DueActions'
import type { DueDetail, DueKind } from './actions/DueActions'
import DuePaymentModal from './DuePaymentModal'

const money = (n: number) => n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Paid / balance due of a part-paid sale or purchase, its payment history and a
 * "Receive payment" / "Pay supplier" button. Shows nothing for ones paid in full.
 * `refreshKey` reloads it (e.g. after a return).
 */
export default function DueBox({ kind, id, number, currency = 'Rs', refreshKey = 0, onChange }: {
  kind: DueKind
  id: number
  number: string
  currency?: string
  refreshKey?: number
  onChange?: (d: DueDetail | null) => void
}) {
  const [d, setD] = useState<DueDetail | null>(null)
  const [paying, setPaying] = useState(false)

  const load = async () => {
    const res = await FetchDueDetail(kind, id)
    setD(res)
    onChange?.(res)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (id) load() }, [kind, id, refreshKey])

  if (!d || d.paid_at_start === null) return null
  const isCustomer = kind === 'customer'
  const cleared = d.due <= 0

  return (
    <div className="no-print-due" style={{ border: `1.5px solid ${cleared ? '#86efac' : '#fdba74'}`, background: cleared ? '#f0fdf4' : '#fff7ed', borderRadius: 8, padding: '12px 14px', margin: '14px 0', textAlign: 'left' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', fontSize: 13 }}>
          <div><div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase' }}>Total</div><b>{currency} {money(d.total)}</b></div>
          <div><div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase' }}>{isCustomer ? 'Paid at sale' : 'Paid at purchase'}</div><b>{currency} {money(d.paid_at_start)}</b></div>
          {d.received_later > 0 && (
            <div><div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase' }}>{isCustomer ? 'Received later' : 'Paid later'}</div><b style={{ color: '#15803d' }}>{currency} {money(d.received_later)}</b></div>
          )}
          <div>
            <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase' }}>{isCustomer ? 'Balance due' : 'Still owed to supplier'}</div>
            {cleared
              ? <b style={{ color: '#15803d' }}><i className="fa fa-check-circle" /> Fully paid</b>
              : <b style={{ color: '#b45309', fontSize: 17 }}>{currency} {money(d.due)}</b>}
          </div>
        </div>
        {!cleared && d.canReceive && (
          <button type="button" className={`btn btn-sm ${isCustomer ? 'btn-success' : 'btn-primary'}`} onClick={() => setPaying(true)}>
            <i className={`fa ${isCustomer ? 'fa-download' : 'fa-upload'}`} /> {isCustomer ? 'Receive payment' : 'Pay supplier'}
          </button>
        )}
      </div>

      {d.entries.length > 0 && (
        <table className="table table-condensed" style={{ marginTop: 10, marginBottom: 0, fontSize: 12, background: 'transparent' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Date</th>
              <th style={{ textAlign: 'left' }}>How</th>
              <th style={{ textAlign: 'left' }}>Reference / note</th>
              <th style={{ textAlign: 'left' }}>By</th>
              <th style={{ textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {d.entries.map(e => (
              <tr key={e.payment_id} style={{ color: e.entry_type === 'return' ? '#6b7280' : undefined }}>
                <td style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>{new Date(e.paid_at).toLocaleString()}</td>
                <td style={{ textAlign: 'left' }}>{e.method_label}{e.payment_account_label ? <div style={{ fontSize: 10.5, color: '#6b7280' }}>{e.payment_account_label}</div> : null}</td>
                <td style={{ textAlign: 'left' }}>{[e.reference, e.note].filter(Boolean).join(' · ') || '—'}</td>
                <td style={{ textAlign: 'left' }}>{e.created_by}</td>
                <td style={{ textAlign: 'right', fontWeight: 700 }}>{e.entry_type === 'return' ? 'off due ' : ''}{money(e.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {paying && (
        <DuePaymentModal kind={kind} id={id} number={number} partyName={d.party_name} due={d.due} currency={currency}
          onClose={() => setPaying(false)} onDone={() => { setPaying(false); load() }} />
      )}
    </div>
  )
}
