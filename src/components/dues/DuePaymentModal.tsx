'use client'

import React, { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { RecordDuePayment } from './actions/DueActions'
import type { DueKind } from './actions/DueActions'
import { FetchPaymentAccounts } from '../settings/actions/PaymentAccountActions'
import type { PaymentAccount } from '../settings/actions/PaymentAccountActions'
import { DUE_PAYMENT_METHODS } from '@/lib/dues'

/** Record money received from a customer (or paid to a supplier) against a due. */
export default function DuePaymentModal({ kind, id, number, partyName, due, currency = 'Rs', onClose, onDone }: {
  kind: DueKind
  id: number
  number: string
  partyName: string
  due: number
  currency?: string
  onClose: () => void
  onDone: (dueLeft: number) => void
}) {
  const [amount, setAmount] = useState(String(due))
  const [method, setMethod] = useState('cash')
  const [accounts, setAccounts] = useState<PaymentAccount[]>([])
  const [accountId, setAccountId] = useState<number | null>(null)
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => { FetchPaymentAccounts().then(setAccounts).catch(() => setAccounts([])) }, [])
  const usesAccount = method === 'bank' || method === 'easypaisa'
  const forMethod = accounts.filter(a => a.type === method)
  useEffect(() => {
    if (!usesAccount) { setAccountId(null); return }
    setAccountId(forMethod.find(a => a.is_default)?.account_id ?? forMethod[0]?.account_id ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, accounts])

  const value = Number(amount) || 0
  const left = Math.max(0, Math.round((due - value) * 100) / 100)
  const tooMuch = value > due + 0.005
  const isCustomer = kind === 'customer'

  const save = async () => {
    setSaving(true)
    const res = await RecordDuePayment({ kind, id, amount: value, payment_method: method, payment_account_id: accountId, reference, note })
    setSaving(false)
    if (!res.success) return toast.error(res.message)
    toast.success(res.due > 0 ? `Saved — ${currency} ${res.due.toFixed(2)} still due` : 'Saved — fully paid now')
    onDone(res.due)
  }

  const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: .4, marginBottom: 4, display: 'block' }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 10000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 70 }}
      onClick={e => { if (e.target === e.currentTarget && !saving) onClose() }}>
      <div style={{ background: '#fff', borderRadius: 10, width: '94%', maxWidth: 460, boxShadow: '0 20px 50px rgba(0,0,0,.25)', textAlign: 'left' }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: isCustomer ? '#ecfdf5' : '#eff6ff', borderRadius: '10px 10px 0 0' }}>
          <b style={{ fontSize: 15 }}>
            <i className={`fa ${isCustomer ? 'fa-download' : 'fa-upload'}`} style={{ marginRight: 7 }} />
            {isCustomer ? 'Receive payment' : 'Pay supplier'}
          </b>
          <button type="button" className="close" onClick={onClose} disabled={saving}>&times;</button>
        </div>
        <div style={{ padding: 18 }}>
          <div style={{ fontSize: 13, color: '#374151', marginBottom: 12 }}>
            {isCustomer ? 'From' : 'To'} <b>{partyName}</b> · {number}
            <div style={{ marginTop: 4 }}>Balance due: <b style={{ color: '#b45309', fontSize: 15 }}>{currency} {due.toFixed(2)}</b></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <span style={label}>Amount ({currency})</span>
              <input type="number" min={0} step="0.01" className="form-control" value={amount} autoFocus
                onChange={e => setAmount(e.target.value)} onFocus={e => e.target.select()} style={{ fontSize: 16, fontWeight: 700 }} />
            </div>
            <div>
              <span style={label}>{isCustomer ? 'Received by' : 'Paid by'}</span>
              <select className="form-control" value={method} onChange={e => setMethod(e.target.value)}>
                {Object.entries(DUE_PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          {usesAccount && forMethod.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <span style={label}>{isCustomer ? 'Into account' : 'From account'}</span>
              <select className="form-control" value={accountId ?? ''} onChange={e => setAccountId(Number(e.target.value) || null)}>
                {forMethod.map(a => <option key={a.account_id} value={a.account_id}>{a.title} · {a.account_no}</option>)}
              </select>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 10 }}>
            <div>
              <span style={label}>Reference (optional)</span>
              <input className="form-control" value={reference} maxLength={100} placeholder="Txn ID, cheque no…" onChange={e => setReference(e.target.value)} />
            </div>
            <div>
              <span style={label}>Note (optional)</span>
              <input className="form-control" value={note} maxLength={1000} onChange={e => setNote(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
            {[due, Math.round(due / 2)].filter((v, i, a) => v > 0 && a.indexOf(v) === i).map(v => (
              <button key={v} type="button" className="btn btn-default btn-xs" onClick={() => setAmount(String(v))}>
                {v === due ? 'Full' : 'Half'} · {currency} {v.toFixed(0)}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 14, padding: '9px 12px', borderRadius: 6, background: tooMuch ? '#fef2f2' : '#f8fafc', border: `1px solid ${tooMuch ? '#fecaca' : '#e5e7eb'}`, fontSize: 13 }}>
            {tooMuch
              ? <span style={{ color: '#b91c1c' }}>That is more than the balance due ({currency} {due.toFixed(2)}).</span>
              : left > 0
                ? <>After this, still due: <b style={{ color: '#b45309' }}>{currency} {left.toFixed(2)}</b></>
                : <span style={{ color: '#15803d', fontWeight: 700 }}><i className="fa fa-check" /> This clears the due</span>}
          </div>
        </div>
        <div style={{ padding: '12px 18px', borderTop: '1px solid #e5e7eb', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-default" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={`btn ${isCustomer ? 'btn-success' : 'btn-primary'}`} onClick={save} disabled={saving || tooMuch || value <= 0}>
            {saving ? <><i className="fa fa-spinner fa-spin" /> Saving…</> : <><i className="fa fa-check" /> Save {currency} {value.toFixed(2)}</>}
          </button>
        </div>
      </div>
    </div>
  )
}
