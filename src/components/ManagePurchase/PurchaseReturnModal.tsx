'use client'

import React, { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ReturnPurchaseItems, CancelPurchase } from './actions/PurchaseReturnActions'
import type { PurchaseReturnInfo } from './actions/PurchaseReturnActions'
import { RETURN_REASONS, SETTLEMENTS, r1, r2 } from '@/lib/purchaseReturn'

type Props = {
  info: PurchaseReturnInfo
  mode: 'return' | 'cancel'
  onClose: () => void
  onDone: (returnNumber: string) => void
}

type Row = { qty: string; damaged: boolean }

/** Send items of a purchase back to the supplier, or cancel the whole purchase. */
export default function PurchaseReturnModal({ info, mode, onClose, onDone }: Props) {
  const [rows, setRows] = useState<Record<number, Row>>({})
  const [reason, setReason] = useState<string>(mode === 'cancel' ? 'Order cancelled' : '')
  const [settlement, setSettlement] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmText, setConfirmText] = useState('')

  const set = (id: number, patch: Partial<Row>) => setRows(prev => {
    const base: Row = prev[id] ?? { qty: '', damaged: false }
    return { ...prev, [id]: { ...base, ...patch } }
  })

  const planned = useMemo(() => info.lines.map(l => {
    const r = rows[l.purchase_product_id]
    const qty = Number(r?.qty) || 0
    const damaged = Boolean(r?.damaged)
    const max = damaged ? r1(l.left - 0) : Math.min(l.left, l.maxFromStock)
    const over = qty > max + 1e-9
    return { l, qty, damaged, max: r1(max), over, value: r2(qty * l.unit_price) }
  }), [info.lines, rows])

  // Cancel = everything that is left on the purchase
  const cancelValue = r2(info.lines.reduce((s, l) => s + l.left * l.unit_price, 0))
  const total = mode === 'cancel' ? cancelValue : r2(planned.reduce((s, p) => s + (p.over ? 0 : p.value), 0))
  const anyQty = planned.some(p => p.qty > 0)
  const anyOver = planned.some(p => p.over)

  const submit = async () => {
    if (!reason) return toast.error('Choose a reason.')
    if (!settlement) return toast.error('Choose how the supplier is settling this.')
    if (mode === 'return') {
      if (!anyQty) return toast.error('Enter a quantity to return for at least one item.')
      if (anyOver) return toast.error('One of the quantities is more than can be returned.')
    } else if (confirmText.trim().toUpperCase() !== 'CANCEL') {
      return toast.error('Type CANCEL to confirm.')
    }
    setSaving(true)
    const res = mode === 'cancel'
      ? await CancelPurchase(info.purchase_id, { reason, settlement, note })
      : await ReturnPurchaseItems(info.purchase_id, {
          reason, settlement, note,
          items: planned.filter(p => p.qty > 0).map(p => ({ purchase_product_id: p.l.purchase_product_id, qty: p.qty, from_stock: !p.damaged })),
        })
    setSaving(false)
    if (!res.success) return toast.error(res.message)
    toast.success(mode === 'cancel' ? `Purchase cancelled — ${res.return_number}` : `Return saved — ${res.return_number}`)
    onDone(res.return_number)
  }

  const danger = mode === 'cancel'
  return (
    <div className="modal fade in" style={{ display: 'block', background: 'rgba(0,0,0,0.5)', position: 'fixed', inset: 0, zIndex: 9999, overflowY: 'auto' }}>
      <div className="modal-dialog modal-lg" style={{ marginTop: 40 }}>
        <div className="modal-content">
          <div className="modal-header" style={{ background: danger ? '#b91c1c' : '#d97706', color: '#fff' }}>
            <button onClick={onClose} className="close" style={{ color: '#fff', opacity: 1 }}>×</button>
            <h4 className="modal-title">
              <i className={danger ? 'fa fa-ban' : 'fa fa-reply'} /> {danger ? 'Cancel purchase' : 'Return items to supplier'} — {info.purchase_order_number}
            </h4>
          </div>

          <div className="modal-body">
            <p style={{ marginTop: 0, color: '#555' }}>
              Supplier: <b>{info.supplier_name}</b> · Purchase total {info.grand_total.toFixed(2)}
              {info.returned_amount > 0 && <> · already returned {info.returned_amount.toFixed(2)}</>}
            </p>

            {danger && (
              <div className="alert alert-danger" style={{ marginBottom: 12 }}>
                Everything still on this purchase goes back to the supplier: stock that came from it is taken out,
                the purchase is marked <b>CANCELLED</b>, and reports count it as 0. This can&apos;t be undone.
              </div>
            )}

            <div className="table-responsive">
              <table className="table table-bordered table-condensed" style={{ marginBottom: 12 }}>
                <thead style={{ background: '#f5f5f5' }}>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Product</th>
                    <th className="text-right">Price</th>
                    <th className="text-right">Bought</th>
                    <th className="text-right">Returned</th>
                    <th className="text-right">In stock</th>
                    {danger ? <th className="text-right">Goes back</th> : <>
                      <th style={{ width: 110 }}>Return qty</th>
                      <th style={{ width: 120 }} title="Tick when the goods are damaged and no longer in sellable stock — stock is then not reduced">Damaged / not in stock</th>
                    </>}
                    <th className="text-right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {planned.map(({ l, qty, damaged, max, over, value }) => (
                    <tr key={l.purchase_product_id} style={{ opacity: l.left <= 0 ? 0.5 : 1 }}>
                      <td style={{ textAlign: 'left' }}>{l.product_name} <span style={{ color: '#888', fontSize: 11 }}>{l.product_code}</span></td>
                      <td className="text-right">{l.unit_price.toFixed(2)}</td>
                      <td className="text-right">{l.bought}</td>
                      <td className="text-right">{l.returned > 0 ? l.returned : '—'}</td>
                      <td className="text-right">{l.inStock}</td>
                      {danger ? (
                        <td className="text-right"><b>{l.left}</b></td>
                      ) : (
                        <>
                          <td>
                            {l.left <= 0 ? <span style={{ color: '#888', fontSize: 12 }}>all returned</span> : (
                              <>
                                <input type="number" min={0} step="0.1" max={max} className="form-control input-sm"
                                  value={rows[l.purchase_product_id]?.qty ?? ''} placeholder="0"
                                  onChange={e => set(l.purchase_product_id, { qty: e.target.value })}
                                  style={over ? { borderColor: '#b91c1c' } : undefined} />
                                <div style={{ fontSize: 10.5, color: over ? '#b91c1c' : '#888' }}>max {max}</div>
                              </>
                            )}
                          </td>
                          <td className="text-center">
                            {l.left > 0 && (
                              <input type="checkbox" checked={damaged} onChange={e => set(l.purchase_product_id, { damaged: e.target.checked })} />
                            )}
                          </td>
                        </>
                      )}
                      <td className="text-right">{danger ? r2(l.left * l.unit_price).toFixed(2) : qty > 0 ? value.toFixed(2) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ fontWeight: 700, background: '#fafafa' }}>
                    <td colSpan={danger ? 6 : 7} className="text-right">{danger ? 'Total going back' : 'Total to return'}</td>
                    <td className="text-right">{total.toFixed(2)}</td>
                  </tr>
                  <tr>
                    <td colSpan={danger ? 6 : 7} className="text-right" style={{ color: '#555' }}>Purchase total after this</td>
                    <td className="text-right"><b>{r2(info.grand_total - info.returned_amount - total).toFixed(2)}</b></td>
                  </tr>
                  {info.due_amount > 0 && total > 0 && (
                    <>
                      <tr>
                        <td colSpan={danger ? 6 : 7} className="text-right" style={{ color: '#b45309' }}>
                          Taken off what you still owe the supplier ({info.due_amount.toFixed(2)} owed)
                        </td>
                        <td className="text-right" style={{ color: '#b45309' }}>−{Math.min(total, info.due_amount).toFixed(2)}</td>
                      </tr>
                      <tr>
                        <td colSpan={danger ? 6 : 7} className="text-right"><b>Supplier gives back / credits</b></td>
                        <td className="text-right"><b>{r2(Math.max(0, total - info.due_amount)).toFixed(2)}</b></td>
                      </tr>
                    </>
                  )}
                </tfoot>
              </table>
            </div>
            {!danger && (
              <p style={{ fontSize: 12, color: '#666', marginTop: -4 }}>
                Normal returns take the goods out of stock. Tick <b>Damaged / not in stock</b> for goods that are already
                off the shelf (arrived damaged or damaged later) — stock is then not reduced again.
              </p>
            )}

            <div className="row">
              <div className="col-sm-6 form-group">
                <label>Reason</label>
                <select className="form-control" value={reason} onChange={e => setReason(e.target.value)}>
                  <option value="">Choose…</option>
                  {RETURN_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div className="col-sm-6 form-group">
                <label>Supplier settlement</label>
                <select className="form-control" value={settlement} onChange={e => setSettlement(e.target.value)}>
                  <option value="">Choose…</option>
                  {Object.entries(SETTLEMENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>
            <div className="form-group">
              <label>Note (optional)</label>
              <textarea className="form-control" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. returned via supplier's rider, credit note no. 123" />
            </div>
            {danger && (
              <div className="form-group">
                <label>Type <b>CANCEL</b> to confirm</label>
                <input className="form-control" value={confirmText} onChange={e => setConfirmText(e.target.value)} style={{ maxWidth: 200 }} />
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button className="btn btn-default" onClick={onClose} disabled={saving}>Close</button>
            <button className={`btn ${danger ? 'btn-danger' : 'btn-warning'}`} onClick={submit} disabled={saving}>
              {saving ? <><i className="fa fa-spinner fa-spin" /> Saving…</> : danger ? <><i className="fa fa-ban" /> Cancel purchase</> : <><i className="fa fa-reply" /> Save return ({total.toFixed(2)})</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
