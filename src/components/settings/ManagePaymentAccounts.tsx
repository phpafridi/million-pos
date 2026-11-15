'use client'

import React, { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DeleteConfirmDialog from '@/components/shared/DeleteConfirmDialog'
import {
  FetchPaymentAccounts, SavePaymentAccount, SetDefaultPaymentAccount, RemovePaymentAccount,
  PaymentAccount, PaymentAccountType,
} from './actions/PaymentAccountActions'

const emptyForm = { account_id: undefined as number | undefined, type: 'bank' as PaymentAccountType, title: '', holder_name: '', account_no: '', is_default: false }

export default function ManagePaymentAccounts() {
  const [accounts, setAccounts] = useState<PaymentAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [pendingRemove, setPendingRemove] = useState<PaymentAccount | null>(null)

  const load = async () => {
    setLoading(true)
    setAccounts(await FetchPaymentAccounts())
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    const res = await SavePaymentAccount(form)
    setSaving(false)
    if (res.success) { toast.success(res.message); setForm(emptyForm); load() }
    else toast.error(res.message)
  }

  const isBank = form.type === 'bank'

  return (
    // Shown as a tab inside Settings › Business Profile.
    <div>
      <div className="row">
        <div className="col-md-5">
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 4, marginBottom: 15 }}>
            <h4 style={{ margin: 0, padding: '10px 15px', borderBottom: '1px solid #e5e7eb', background: '#f9fafb', fontSize: 15, fontWeight: 600 }}>
              {form.account_id ? 'Edit payment account' : 'Add payment account'}
            </h4>
            <form onSubmit={submit}>
              <div style={{ padding: 15 }}>
                <div className="form-group">
                  <label>Type</label>
                  <select className="form-control" value={form.type} onChange={e => setForm({ ...form, type: e.target.value as PaymentAccountType })}>
                    <option value="bank">Bank</option>
                    <option value="easypaisa">Easypaisa</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>{isBank ? 'Bank name' : 'Title'}</label>
                  <input className="form-control" value={form.title} maxLength={120}
                    placeholder={isBank ? 'Meezan Bank' : 'Shop Easypaisa'}
                    onChange={e => setForm({ ...form, title: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>Account holder <span className="text-muted">(optional)</span></label>
                  <input className="form-control" value={form.holder_name} maxLength={120}
                    placeholder="Millionaire Store" onChange={e => setForm({ ...form, holder_name: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>{isBank ? 'Account number / IBAN' : 'Easypaisa mobile number'}</label>
                  <input className="form-control" value={form.account_no} maxLength={64}
                    placeholder={isBank ? 'PK36MEZN0001234567890123' : '03451234567'}
                    onChange={e => setForm({ ...form, account_no: e.target.value })} />
                </div>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
                  <input type="checkbox" checked={form.is_default} onChange={e => setForm({ ...form, is_default: e.target.checked })} />
                  Default {isBank ? 'bank' : 'Easypaisa'} account (pre-selected on the sale screen)
                </label>
              </div>
              <div style={{ padding: '10px 15px', borderTop: '1px solid #e5e7eb' }}>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : form.account_id ? 'Save changes' : 'Add account'}
                </button>
                {form.account_id && (
                  <button type="button" className="btn btn-default" style={{ marginLeft: 8 }} onClick={() => setForm(emptyForm)}>Cancel</button>
                )}
              </div>
            </form>
          </div>
        </div>

        <div className="col-md-7">
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 4 }}>
            <h4 style={{ margin: 0, padding: '10px 15px', borderBottom: '1px solid #e5e7eb', background: '#f9fafb', fontSize: 15, fontWeight: 600 }}>
              Your payment accounts
            </h4>
            <div className="table-responsive" style={{ padding: 15 }}>
              <table className="table table-bordered table-hover" style={{ marginBottom: 0 }}>
                <thead>
                  <tr><th>Type</th><th>Bank / title</th><th>Account</th><th>Holder</th><th>Default</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={6} className="text-center">Loading…</td></tr>
                  ) : accounts.length === 0 ? (
                    <tr><td colSpan={6} className="text-center text-muted">Add your bank and Easypaisa accounts so they can be picked on the sale screen.</td></tr>
                  ) : accounts.map(a => (
                    <tr key={a.account_id}>
                      <td>
                        <i className={`fa ${a.type === 'bank' ? 'fa-university' : 'fa-mobile'}`} style={{ marginRight: 6 }} />
                        {a.type === 'bank' ? 'Bank' : 'Easypaisa'}
                      </td>
                      <td>{a.title}</td>
                      <td style={{ fontFamily: 'monospace' }}>{a.account_no}</td>
                      <td>{a.holder_name || '—'}</td>
                      <td>
                        {a.is_default ? <span className="label label-success">Default</span> : (
                          <button type="button" className="btn btn-default btn-xs" onClick={async () => {
                            const r = await SetDefaultPaymentAccount(a.account_id)
                            r.success ? (toast.success(r.message), load()) : toast.error(r.message)
                          }}>Set default</button>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button type="button" className="btn btn-primary btn-xs" title="Edit"
                          onClick={() => setForm({ account_id: a.account_id, type: a.type, title: a.title, holder_name: a.holder_name, account_no: a.account_no, is_default: a.is_default })}>
                          <i className="fa fa-pencil" />
                        </button>{' '}
                        <button type="button" className="btn btn-danger btn-xs" title="Remove" onClick={() => setPendingRemove(a)}>
                          <i className="fa fa-trash" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <DeleteConfirmDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => { if (!open) setPendingRemove(null) }}
        title="Remove payment account"
        description={pendingRemove ? `Remove ${pendingRemove.title} (${pendingRemove.account_no})? Past sales keep showing it; it just won't be offered on new sales.` : ''}
        onConfirm={async () => {
          if (!pendingRemove) return
          const r = await RemovePaymentAccount(pendingRemove.account_id)
          setPendingRemove(null)
          r.success ? (toast.success(r.message), load()) : toast.error(r.message)
        }}
      />
    </div>
  )
}
