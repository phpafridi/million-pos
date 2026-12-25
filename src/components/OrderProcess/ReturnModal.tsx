'use client'

import React, { useEffect, useState } from 'react'
import { ProcessReturn, ReturnItem, ExchangeItem } from './actions/ProcessReturn'
import PhotoPicker from '../shared/PhotoPicker'
import { UploadEntityPhotos } from '@/lib/entityPhotos'
import { toast } from 'sonner'

type OrderDetail = {
  product_id: number
  product_name: string
  product_code: string
  product_quantity: number
  selling_price: number
  sub_total: number
}

type AllProduct = {
  product_id: number
  product_name: string
  product_code: string
  selling_price: number
  inventory: number
}

type Props = {
  orderId: number
  orderNo: number
  orderDetails: OrderDetail[]
  allProducts: AllProduct[]
  onClose: () => void
  onSuccess: () => void
  processedBy: string
  /** Share of the list price the customer actually paid (order discount) — 1 when no discount. */
  paidShare?: number
  /** What the customer still owes on this sale — a refund comes off it first. */
  dueAmount?: number
}

export default function ReturnModal({
  orderId,
  orderNo,
  orderDetails,
  allProducts,
  onClose,
  onSuccess,
  processedBy,
  paidShare = 1,
  dueAmount = 0,
}: Props) {
  const [returnType, setReturnType] = useState<'payment' | 'exchange'>('payment')
  const [refundMethod, setRefundMethod] = useState<'cash' | 'card' | 'bank_transfer' | 'easypaisa' | 'jazzcash' | 'store_credit'>('cash')
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({})
  const [exchangeItems, setExchangeItems] = useState<
    { product_id: number; product_name: string; product_code: string; qty: number; unit_price: number }[]
  >([])
  const [exchangeSearch, setExchangeSearch] = useState('')
  const [discountValue, setDiscountValue] = useState('')
  const [discountMode, setDiscountMode] = useState<'rs' | 'pct'>('rs')
  const [note, setNote] = useState('')
  const [photoFiles, setPhotoFiles] = useState<File[]>([])
  const [loading, setLoading] = useState(false)

  const filteredExchangeProducts = allProducts.filter(
    (p) =>
      !exchangeItems.find((e) => e.product_id === p.product_id) &&
      (p.product_name.toLowerCase().includes(exchangeSearch.toLowerCase()) ||
        p.product_code.toLowerCase().includes(exchangeSearch.toLowerCase()))
  )

  const returnTotal = orderDetails.reduce((sum, d) => {
    const qty = returnQtys[d.product_id] || 0
    return sum + qty * d.selling_price
  }, 0)

  // A discounted sale is refunded at what the customer actually paid.
  const share = paidShare > 0 && paidShare < 1 ? paidShare : 1
  const refundAmount = Math.round(returnTotal * share * 100) / 100
  const saleDiscountShare = Math.round((returnTotal - refundAmount) * 100) / 100

  const exchangeTotal = exchangeItems.reduce((s, i) => s + i.qty * i.unit_price, 0)
  // Discount on the replacement items (Rs, or % of the exchange total).
  const discountInput = Math.max(0, Number(discountValue) || 0)
  const exchangeDiscount = Math.min(exchangeTotal,
    Math.round((discountMode === 'pct' ? exchangeTotal * Math.min(discountInput, 100) / 100 : discountInput) * 100) / 100)
  const exchangeNet = exchangeTotal - exchangeDiscount

  const addExchangeItem = (product: AllProduct) => {
    setExchangeItems((prev) => [
      ...prev,
      {
        product_id: product.product_id,
        product_name: product.product_name,
        product_code: product.product_code,
        qty: 1,
        unit_price: product.selling_price,
      },
    ])
    setExchangeSearch('')
  }

  const updateExchangeQty = (product_id: number, qty: number) => {
    setExchangeItems((prev) =>
      prev.map((i) => (i.product_id === product_id ? { ...i, qty } : i))
    )
  }

  const removeExchangeItem = (product_id: number) => {
    setExchangeItems((prev) => prev.filter((i) => i.product_id !== product_id))
  }

  const handleSubmit = async () => {
    const returnedItems: ReturnItem[] = orderDetails
      .filter((d) => (returnQtys[d.product_id] || 0) > 0)
      .map((d) => ({
        product_id: d.product_id,
        product_name: d.product_name,
        product_code: d.product_code,
        qty: returnQtys[d.product_id],
        unit_price: d.selling_price,
      }))

    if (returnedItems.length === 0) {
      toast.error('Please select at least one item to return')
      return
    }

    if (returnType === 'exchange' && exchangeItems.length === 0) {
      toast.error('Please add exchange items')
      return
    }

    if (returnType === 'exchange') {
      // the returned item counts at what the customer actually paid for it
      const diff = Math.abs(refundAmount - exchangeNet)
      if (diff > refundAmount * 0.05 + 1) {
        toast.error(
          `Amount mismatch: Return value is ${refundAmount.toFixed(2)}${saleDiscountShare > 0 ? ' (as paid, after the sale discount)' : ''} but exchange value is ${exchangeNet.toFixed(2)}${exchangeDiscount ? ' after discount' : ''}`
        )
        return
      }
    }

    setLoading(true)
    const res = await ProcessReturn({
      order_id: orderId,
      return_type: returnType,
      refund_method: returnType === 'payment' ? refundMethod : undefined,
      returned_items: returnedItems,
      exchange_items: returnType === 'exchange' ? exchangeItems : undefined,
      exchange_discount: returnType === 'exchange' ? exchangeDiscount : 0,
      note,
      processed_by: processedBy,
    })
    setLoading(false)

    if (res.success) {
      if (photoFiles.length > 0 && res.return_id) {
        try {
          const upload = await UploadEntityPhotos('return', res.return_id, photoFiles, processedBy)
          if (!upload.success) toast.error(`Return processed, but the photos were not uploaded: ${upload.error}`)
        } catch (photoErr) {
          console.error('Failed to upload photos:', photoErr)
          toast.error('Return processed, but photos failed to upload')
        }
      }
      toast.success(res.message)
      onSuccess()
    } else {
      toast.error(res.message)
    }
  }

  return (
    <div
      className="modal fade in"
      style={{
        display: 'block',
        background: 'rgba(0,0,0,0.5)',
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        overflowY: 'auto',
      }}
    >
      <div className="modal-dialog modal-lg" style={{ marginTop: '40px' }}>
        <div className="modal-content">
          <div className="modal-header" style={{ background: '#d9534f', color: '#fff' }}>
            <button onClick={onClose} className="close" style={{ color: '#fff', opacity: 1 }}>
              ×
            </button>
            <h4 className="modal-title">
              <i className="fa fa-undo" /> Process Return — Order #{orderNo}
            </h4>
          </div>

          <div className="modal-body">
            {/* Return Type */}
            <div className="form-group">
              <label className="control-label">Return Type</label>
              <div>
                <label className="radio-inline">
                  <input
                    type="radio"
                    value="payment"
                    checked={returnType === 'payment'}
                    onChange={() => setReturnType('payment')}
                  />{' '}
                  <strong>Payment Refund</strong> — Refund money, restore stock
                </label>
                &nbsp;&nbsp;&nbsp;
                <label className="radio-inline">
                  <input
                    type="radio"
                    value="exchange"
                    checked={returnType === 'exchange'}
                    onChange={() => setReturnType('exchange')}
                  />{' '}
                  <strong>Exchange</strong> — Swap with another product of same value
                </label>
              </div>
            </div>

            {returnType === 'payment' && (
              <div className="form-group">
                <label className="control-label">Refund Method</label>
                <select
                  className="form-control"
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as typeof refundMethod)}
                  style={{ maxWidth: 280 }}
                >
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="easypaisa">Easypaisa</option>
                  <option value="jazzcash">JazzCash</option>
                  <option value="store_credit">Store Credit</option>
                </select>
              </div>
            )}

            <hr />

            {/* Items to Return */}
            <h5>
              <strong>Select Items to Return</strong>
            </h5>
            <table className="table table-bordered table-sm">
              <thead className="thead-light">
                <tr>
                  <th>Product</th>
                  <th>Sold Qty</th>
                  <th>Unit Price</th>
                  <th>Return Qty</th>
                  <th>Return Value</th>
                </tr>
              </thead>
              <tbody>
                {orderDetails.map((d) => {
                  const rQty = returnQtys[d.product_id] || 0
                  return (
                    <tr key={d.product_id}>
                      <td>{d.product_name}</td>
                      <td>{d.product_quantity}</td>
                      <td>{d.selling_price.toFixed(2)}</td>
                      <td>
                        <input
                          type="number"
                          className="form-control"
                          style={{ width: 90 }}
                          min={0}
                          max={d.product_quantity}
                          step="any"
                          value={rQty || ''}
                          placeholder="0"
                          onChange={(e) => {
                            const v = Math.min(
                              parseFloat(e.target.value) || 0,
                              d.product_quantity
                            )
                            setReturnQtys((prev) => ({ ...prev, [d.product_id]: v }))
                          }}
                        />
                      </td>
                      <td className="text-right">
                        {(rQty * d.selling_price).toFixed(2)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} className="text-right">
                    <strong>Total Return Value:</strong>
                  </td>
                  <td className="text-right">
                    <strong>{returnTotal.toFixed(2)}</strong>
                  </td>
                </tr>
                {saleDiscountShare > 0 && (
                  <>
                    <tr>
                      <td colSpan={4} className="text-right" style={{ color: '#d9534f' }}>
                        Less sale discount ({Math.round((1 - share) * 1000) / 10}% given on this order):
                      </td>
                      <td className="text-right" style={{ color: '#d9534f' }}>-{saleDiscountShare.toFixed(2)}</td>
                    </tr>
                    <tr>
                      <td colSpan={4} className="text-right"><strong>{returnType === 'payment' ? 'Refund to Customer:' : 'Returned value (as paid):'}</strong></td>
                      <td className="text-right"><strong style={{ fontSize: 15 }}>{refundAmount.toFixed(2)}</strong></td>
                    </tr>
                  </>
                )}
                {returnType === 'payment' && dueAmount > 0 && refundAmount > 0 && (() => {
                  const offDue = Math.min(refundAmount, dueAmount)
                  const back = Math.max(0, Math.round((refundAmount - offDue) * 100) / 100)
                  return (
                    <>
                      <tr>
                        <td colSpan={4} className="text-right" style={{ color: '#b45309' }}>
                          Taken off the customer&apos;s balance due ({dueAmount.toFixed(2)} owed):
                        </td>
                        <td className="text-right" style={{ color: '#b45309' }}>-{offDue.toFixed(2)}</td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="text-right"><strong>Give back to customer:</strong></td>
                        <td className="text-right"><strong style={{ fontSize: 15, color: back > 0 ? '#15803d' : '#6b7280' }}>{back.toFixed(2)}</strong></td>
                      </tr>
                    </>
                  )
                })()}
              </tfoot>
            </table>

            {/* Exchange Section */}
            {returnType === 'exchange' && (
              <>
                <hr />
                <h5>
                  <strong>Select Exchange Products</strong>{' '}
                  <small className="text-muted">
                    (Exchange value must match return value: {refundAmount.toFixed(2)}{saleDiscountShare > 0 ? ' — what the customer paid after the sale discount' : ''})
                  </small>
                </h5>

                <div className="input-group mb-2">
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Search product to exchange with..."
                    value={exchangeSearch}
                    onChange={(e) => setExchangeSearch(e.target.value)}
                  />
                </div>

                {/* Search Results */}
                {exchangeSearch && (
                  <div
                    className="list-group"
                    style={{ maxHeight: 200, overflowY: 'auto', marginBottom: 12 }}
                  >
                    {filteredExchangeProducts.slice(0, 20).map((p) => (
                      <button
                        key={p.product_id}
                        type="button"
                        className="list-group-item list-group-item-action"
                        onClick={() => addExchangeItem(p)}
                      >
                        <strong>{p.product_name}</strong> — {p.product_code} — Price:{' '}
                        {p.selling_price.toFixed(2)} — Stock: {p.inventory}
                      </button>
                    ))}
                    {filteredExchangeProducts.length === 0 && (
                      <div className="list-group-item text-muted">No products found</div>
                    )}
                  </div>
                )}

                {exchangeItems.length > 0 && (
                  <table className="table table-bordered table-sm">
                    <thead className="thead-light">
                      <tr>
                        <th>Product</th>
                        <th>Unit Price</th>
                        <th>Qty</th>
                        <th>Total</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {exchangeItems.map((item) => (
                        <tr key={item.product_id}>
                          <td>{item.product_name}</td>
                          <td>{item.unit_price.toFixed(2)}</td>
                          <td>
                            <input
                              type="number"
                              className="form-control"
                              style={{ width: 80 }}
                              min={0.1}
                              step="any"
                              value={item.qty}
                              onChange={(e) =>
                                updateExchangeQty(
                                  item.product_id,
                                  parseFloat(e.target.value) || 1
                                )
                              }
                            />
                          </td>
                          <td>{(item.qty * item.unit_price).toFixed(2)}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-danger btn-xs"
                              onClick={() => removeExchangeItem(item.product_id)}
                            >
                              <i className="fa fa-trash" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={3} className="text-right">
                          <strong>Exchange Total:</strong>
                        </td>
                        <td className="text-right"><strong>{exchangeTotal.toFixed(2)}</strong></td>
                        <td />
                      </tr>
                      <tr>
                        <td colSpan={3} className="text-right" style={{ verticalAlign: 'middle' }}>
                          <strong>Discount:</strong>
                        </td>
                        <td className="text-right">
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                            <select className="form-control input-sm" style={{ width: 62 }} value={discountMode}
                              onChange={(e) => setDiscountMode(e.target.value as 'rs' | 'pct')}>
                              <option value="rs">Rs</option>
                              <option value="pct">%</option>
                            </select>
                            <input type="number" min={0} step="any" className="form-control input-sm text-right" style={{ width: 90 }}
                              placeholder="0" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} />
                          </div>
                          {exchangeDiscount > 0 && discountMode === 'pct' && (
                            <small className="text-muted">− {exchangeDiscount.toFixed(2)}</small>
                          )}
                        </td>
                        <td />
                      </tr>
                      <tr>
                        <td colSpan={3} className="text-right">
                          <strong>Exchange total after discount:</strong>
                          <div style={{ fontSize: 11, color: '#888' }}>Returned value {refundAmount.toFixed(2)}{saleDiscountShare > 0 ? ' (as paid)' : ''}</div>
                        </td>
                        <td
                          className={`text-right font-bold ${
                            Math.abs(exchangeNet - refundAmount) > refundAmount * 0.05 + 1
                              ? 'text-danger'
                              : 'text-success'
                          }`}
                        >
                          <strong>{exchangeNet.toFixed(2)}</strong>
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                )}
              </>
            )}

            <hr />
            <div className="form-group">
              <label>Note / Reason</label>
              <textarea
                className="form-control"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note about this return..."
              />
            </div>

            <div className="form-group">
              <PhotoPicker files={photoFiles} onChange={setPhotoFiles} label="Photos (condition of returned item)" />
            </div>

            {returnType === 'payment' && (
              <div className="alert alert-warning">
                <i className="fa fa-exclamation-triangle" />{' '}
                <strong>Payment Refund:</strong> Selected items will be restocked. The original
                payment entry will be voided and the order status will be marked as Returned.
              </div>
            )}
            {returnType === 'exchange' && (
              <div className="alert alert-info">
                <i className="fa fa-exchange" />{' '}
                <strong>Exchange:</strong> Returned items will be restocked. Exchange items will be
                deducted from inventory. Order status will be marked as Exchanged.
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-default" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={loading}
              onClick={handleSubmit}
            >
              {loading ? (
                <>
                  <i className="fa fa-spinner fa-spin" /> Processing...
                </>
              ) : (
                <>
                  <i className="fa fa-undo" />{' '}
                  {returnType === 'payment' ? 'Process Refund' : 'Process Exchange'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
