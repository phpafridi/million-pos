'use client'

import React, { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import FetchPurchaseHistory from '../ManagePurchase/actions/FetchPurchaseHistory'
import PurchaseInvoicePDF from './InvoicePDF'
import { hasPermission } from '@/lib/clientPermissions'
import PrintReceipt from '../Print/PrintReceipt'
import { FetchPurchaseReturnInfo } from './actions/PurchaseReturnActions'
import type { PurchaseReturnInfo, PurchaseReturnRecord } from './actions/PurchaseReturnActions'
import PurchaseReturnModal from './PurchaseReturnModal'
import { SETTLEMENTS, STATUS_LABEL } from '@/lib/purchaseReturn'
import DueBox from '../dues/DueBox'
import type { DueDetail } from '../dues/actions/DueActions'

type PurchaseDetail = {
  purchase_product_id: number
  product_name: string
  qty: number
  unit_price: number
  sub_total: number
  measurement_unit: string
  packet_size: number
  attributes: { attribute_name: string; attribute_value: string }[]
}

type PurchaseData = {
  purchase_order_number: string
  supplier_name: string
  supplier_address: string
  supplier_phone: string
  supplier_email: string
  purchase_by: string
  datetime: string
  details: PurchaseDetail[]
  grand_total: number
  status: string
  returned_amount: number
}

// Big diagonal stamp across the invoice (screen, print and PDF).
const WATERMARK: Record<string, { text: string; color: string }> = {
  cancelled: { text: 'CANCELLED', color: '#dc2626' },
  returned: { text: 'RETURNED', color: '#d97706' },
  partly_returned: { text: 'PARTLY RETURNED', color: '#d97706' },
}
const STATUS_STYLE: Record<string, { bg: string; fg: string }> = {
  active: { bg: '#dcfce7', fg: '#166534' },
  partly_returned: { bg: '#fef3c7', fg: '#92400e' },
  returned: { bg: '#fed7aa', fg: '#9a3412' },
  cancelled: { bg: '#fee2e2', fg: '#991b1b' },
}

type Props = {
  id: string
}

export default function ViewInvoice({ id }: Props) {
  const { data: session } = useSession()
  const canView = hasPermission(session, 'action:view-purchase-invoice', 'view')
  const [purchase, setPurchase] = useState<PurchaseData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [info, setInfo] = useState<PurchaseReturnInfo | null>(null)
  const [modal, setModal] = useState<'return' | 'cancel' | null>(null)
  const [reload, setReload] = useState(0)
  // Part-paid purchase: what was paid and what is still owed (null = paid in full)
  const [dueInfo, setDueInfo] = useState<DueDetail | null>(null)

  const getDisplayQuantity = (detail: PurchaseDetail) => {
    const packetSize = detail.packet_size
    const isMultiplePackets = packetSize > 0 && detail.qty % packetSize === 0
    const displayQty = isMultiplePackets ? (detail.qty / packetSize) : detail.qty
    const displayUnit = isMultiplePackets ? 'packet' : detail.measurement_unit
    
    return { displayQty, displayUnit }
  }

  const printInvoice = (id: string) => {
    const printContents = document.getElementById(id)?.innerHTML
    if (!printContents) return
    const originalContents = document.body.innerHTML
    document.body.innerHTML = printContents
    window.print()
    document.body.innerHTML = originalContents
    window.location.reload()
  }

  useEffect(() => {
    const fetchPurchase = async () => {
      try {
        const allPurchases = await FetchPurchaseHistory()

        const p = allPurchases.find(p => p.purchase_id === Number(id))
        if (!p) {
          setLoadError('Purchase not found, or belongs to another franchise.')
          return
        }

        const mapped: PurchaseData = {
          purchase_order_number: p.purchase_order_number.includes('PUR') ? p.purchase_order_number : `PUR${p.purchase_order_number}`,
          supplier_name: p.supplier?.supplier_name || '',
          supplier_address: p.supplier?.address || '',
          supplier_phone: p.supplier?.phone || '',
          supplier_email: p.supplier?.email || '',
          purchase_by: p.purchase_by,
          datetime: new Date(p.datetime).toLocaleDateString(),
          details: p.details.map(d => ({
            purchase_product_id: d.purchase_product_id,
            product_name: d.product?.product_name || '',
            qty: Number(d.qty),
            unit_price: Number(d.unit_price),
            sub_total: Number(d.sub_total),
            measurement_unit: d.product?.measurement_units || '',
            packet_size: Number(d.product?.packet_size) || 0, // Convert packet_size to number
            attributes: d.product?.attributes || [],
          })),
          grand_total: Number(p.grand_total),
          status: p.status || 'active',
          returned_amount: Number(p.returned_amount || 0),
        }

        setPurchase(mapped)
        const ri = await FetchPurchaseReturnInfo(Number(id))
        setInfo(ri.ok ? ri.data : null)
      } catch (err: any) {
        console.error('Failed to load purchase invoice:', err)
        setLoadError(err?.message || 'Failed to load this purchase invoice.')
      }
    }

    fetchPurchase()
  }, [id, reload])

  if (loadError) {
    return (
      <div className="text-center" style={{ padding: 40 }}>
        <div className="alert alert-danger" style={{ display: 'inline-block' }}>{loadError}</div>
      </div>
    )
  }

  if (!purchase) return <div>Loading...</div>

  if (session && !canView) {
    return (
      <div className="text-center" style={{ padding: 40 }}>
        <div className="alert alert-danger" style={{ display: 'inline-block' }}>
          <i className="fa fa-lock" style={{ marginRight: 8 }} />
          You don&apos;t have permission to view purchase invoices. Ask your admin to grant &quot;View Purchase Invoice&quot; access.
        </div>
      </div>
    )
  }

  const status = purchase.status || 'active'
  const mark = WATERMARK[status]
  const returnedByLine = new Map((info?.lines || []).map(l => [l.purchase_product_id, l.returned]))
  const anyReturned = (info?.lines || []).some(l => l.returned > 0)
  const net = Math.round((purchase.grand_total - purchase.returned_amount) * 100) / 100
  const returns: PurchaseReturnRecord[] = info?.returns || []
  const fmtDate = (iso: string) => new Date(iso).toLocaleString()

  return (
    <div className="right-side">
      <section className="content-header">
        <ol className="breadcrumb">
          <li>
            <a href="/dashboard/manage-purchase">Purchase History</a>
          </li>
          <li>
            <a href="#">Purchase</a>
          </li>
          <li>
            <a href="#">Manage Purchase</a>
          </li>
        </ol>
      </section>

      <br />
      <div className="container-fluid">
        <div className="box">
          <div className="box-header box-header-background with-border">
            <h3 className="box-title">
              Purchase Invoice{' '}
              <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 12, verticalAlign: 'middle',
                background: (STATUS_STYLE[status] || STATUS_STYLE.active).bg, color: (STATUS_STYLE[status] || STATUS_STYLE.active).fg }}>
                {STATUS_LABEL[status] || status}
              </span>
            </h3>
            {info?.canReturn && (
              <div className="btn-group pull-right" style={{ marginLeft: 8 }}>
                <button className="btn btn-warning" onClick={() => setModal('return')} disabled={info.lines.every(l => l.left <= 0)}
                  title="Send some items back to the supplier">
                  <i className="fa fa-reply" /> Return items
                </button>
                <button className="btn btn-danger" onClick={() => setModal('cancel')} disabled={!!info.cancelBlockReason}
                  title={info.cancelBlockReason || 'Cancel the whole purchase — everything goes back to the supplier'}>
                  <i className="fa fa-ban" /> Cancel purchase
                </button>
              </div>
            )}
            <div className="btn-group pull-right">
              <button onClick={() => printInvoice('printableArea')} className="btn btn-default">
                Print
              </button>
              <button onClick={() => document.getElementById('hiddenPrintBtn')?.click()} className="btn btn-default" title="Print via thermal receipt printer">
                <i className="fa fa-receipt"></i> Thermal Print
              </button>
               {purchase &&  <span className='btn btn-default'><PurchaseInvoicePDF purchase={{ ...purchase, returns }} /></span>}
            </div>
          </div>

          <div className="box-body">
            {info?.canReturn && info.cancelBlockReason && status !== 'cancelled' && info.lines.some(l => l.left > 0) && (
              <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 6, padding: '6px 10px', marginBottom: 10 }}>
                <i className="fa fa-info-circle" /> {info.cancelBlockReason}
              </div>
            )}
            <div id="printableArea">
              <div className="row">
                <div className="col-md-8 col-md-offset-2">
                  <main style={{ position: 'relative' }}>
                    {mark && (
                      <div aria-hidden style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', zIndex: 2, overflow: 'hidden' }}>
                        <div style={{ transform: 'rotate(-28deg)', fontSize: mark.text.length > 10 ? 64 : 96, fontWeight: 900, letterSpacing: 6,
                          color: mark.color, opacity: 0.16, border: `8px solid ${mark.color}`, borderRadius: 16, padding: '6px 28px', whiteSpace: 'nowrap',
                          WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } as React.CSSProperties}>
                          {mark.text}
                        </div>
                      </div>
                    )}
                    <div id="details" className="clearfix">
                      <div id="client">
                        <div className="to">SUPPLIER:</div>
                        <h2 className="name">{purchase.supplier_name}</h2>
                        <div className="address">
                          <p>{purchase.supplier_address}</p>
                        </div>
                        <div className="address">{purchase.supplier_phone}</div>
                        <div className="email">{purchase.supplier_email}</div>
                      </div>

                      <div id="invoice">
                        <h1>{purchase.purchase_order_number}</h1>
                        <div className="date">Date of Invoice: {purchase.datetime}</div>
                        <div className="date">Purchase by: {purchase.purchase_by}</div>
                      </div>
                    </div>

                    <table border={0} cellSpacing={0} cellPadding={0}>
                      <thead>
                        <tr>
                          <th className="no text-right">#</th>
                          <th className="desc">DESCRIPTION</th>
                          <th className="unit text-right">UNIT PRICE</th>
                          <th className="qty text-right">QUANTITY</th>
                          {anyReturned && <th className="qty text-right">RETURNED</th>}
                          <th className="total text-right">TOTAL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {purchase.details.map((d, idx) => {
                          const { displayQty, displayUnit } = getDisplayQuantity(d)
                          
                          return (
                            <tr key={idx}>
                              <td className="no">{idx + 1}</td>
                              <td className="desc">
                                {d.product_name}
                                {d.attributes && d.attributes.length > 0 && (
                                  <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>
                                    {d.attributes.map((a, ai) => (
                                      <span key={ai} style={{ marginRight: 8 }}>{a.attribute_name}: {a.attribute_value}</span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="unit">{d.unit_price.toFixed(2)}</td>
                              <td className="qty">
                                {displayQty} {displayUnit}
                              </td>
                              {anyReturned && (
                                <td className="qty" style={{ color: (returnedByLine.get(d.purchase_product_id) || 0) > 0 ? '#b91c1c' : undefined }}>
                                  {(returnedByLine.get(d.purchase_product_id) || 0) > 0 ? `−${returnedByLine.get(d.purchase_product_id)}` : '—'}
                                </td>
                              )}
                              <td className="total">{d.sub_total.toFixed(2)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan={2}></td>
                          <td colSpan={anyReturned ? 3 : 2}>GRAND TOTAL</td>
                          <td>{purchase.grand_total.toFixed(2)}</td>
                        </tr>
                        {purchase.returned_amount > 0 && (
                          <>
                            <tr>
                              <td colSpan={2}></td>
                              <td colSpan={anyReturned ? 3 : 2} style={{ color: '#b91c1c' }}>{status === 'cancelled' ? 'CANCELLED (RETURNED TO SUPPLIER)' : 'LESS RETURNED TO SUPPLIER'}</td>
                              <td style={{ color: '#b91c1c' }}>−{purchase.returned_amount.toFixed(2)}</td>
                            </tr>
                            <tr>
                              <td colSpan={2}></td>
                              <td colSpan={anyReturned ? 3 : 2}>NET TOTAL</td>
                              <td>{net.toFixed(2)}</td>
                            </tr>
                          </>
                        )}
                        {dueInfo && dueInfo.paid_at_start !== null && (
                          <>
                            <tr>
                              <td colSpan={2}></td>
                              <td colSpan={anyReturned ? 3 : 2}>PAID</td>
                              <td>{(dueInfo.paid_at_start + dueInfo.received_later).toFixed(2)}</td>
                            </tr>
                            <tr>
                              <td colSpan={2}></td>
                              <td colSpan={anyReturned ? 3 : 2} style={{ color: dueInfo.due > 0 ? '#b45309' : '#15803d' }}>OWED TO SUPPLIER</td>
                              <td style={{ color: dueInfo.due > 0 ? '#b45309' : '#15803d', fontWeight: 700 }}>{dueInfo.due > 0 ? dueInfo.due.toFixed(2) : 'PAID'}</td>
                            </tr>
                          </>
                        )}
                      </tfoot>
                    </table>

                    {returns.length > 0 && (
                      <div style={{ marginTop: 18 }}>
                        <div style={{ fontWeight: 700, color: '#b45309', marginBottom: 6 }}>
                          <i className="fa fa-reply" /> RETURNS TO SUPPLIER
                        </div>
                        {returns.map(r => (
                          <div key={r.return_id} style={{ border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 6, padding: '6px 10px', marginBottom: 6, fontSize: 12.5 }}>
                            <b>{r.return_number}</b> — {r.return_type === 'cancel' ? 'Purchase cancelled' : 'Return'} · {fmtDate(r.return_date)} · by {r.returned_by}
                            <span style={{ float: 'right', fontWeight: 700 }}>−{r.total.toFixed(2)}</span>
                            <div style={{ color: '#555' }}>
                              {r.items.map(i => `${i.product_name} × ${i.qty}${i.from_stock ? '' : ' (damaged)'}`).join(', ')}
                            </div>
                            <div style={{ color: '#777' }}>
                              Reason: {r.reason} · {SETTLEMENTS[r.settlement] || r.settlement}{r.note ? ` · ${r.note}` : ''}
                              <button className="btn btn-default btn-xs no-print" style={{ marginLeft: 8 }} onClick={() => printInvoice(`return-note-${r.return_id}`)}>
                                <i className="fa fa-print" /> Print return note
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </main>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 1100, margin: '0 auto', padding: '0 15px' }}>
        <DueBox kind="supplier" id={Number(id)} number={purchase.purchase_order_number} refreshKey={reload} onChange={setDueInfo} />
      </div>

      {/* Printable return notes (one per return), hidden on screen */}
      <div style={{ display: 'none' }}>
        {returns.map(r => (
          <div key={r.return_id} id={`return-note-${r.return_id}`}>
            <div style={{ fontFamily: 'Arial, sans-serif', padding: 24, color: '#111' }}>
              <h2 style={{ margin: '0 0 4px' }}>{r.return_type === 'cancel' ? 'Purchase Cancellation Note' : 'Purchase Return Note'}</h2>
              <div style={{ fontSize: 13, marginBottom: 14 }}>
                <b>{r.return_number}</b> · {fmtDate(r.return_date)}<br />
                Purchase: {purchase.purchase_order_number} ({purchase.datetime})<br />
                Supplier: <b>{purchase.supplier_name}</b>{purchase.supplier_phone ? ` · ${purchase.supplier_phone}` : ''}
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    {['#', 'Product', 'Qty', 'Unit price', 'Total'].map(h => (
                      <th key={h} style={{ border: '1px solid #999', padding: '5px 8px', textAlign: h === 'Product' || h === '#' ? 'left' : 'right', background: '#eee' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.items.map((i, k) => (
                    <tr key={k}>
                      <td style={{ border: '1px solid #999', padding: '5px 8px' }}>{k + 1}</td>
                      <td style={{ border: '1px solid #999', padding: '5px 8px' }}>{i.product_name} {i.product_code ? `(${i.product_code})` : ''}{i.from_stock ? '' : ' — damaged'}</td>
                      <td style={{ border: '1px solid #999', padding: '5px 8px', textAlign: 'right' }}>{i.qty}</td>
                      <td style={{ border: '1px solid #999', padding: '5px 8px', textAlign: 'right' }}>{i.unit_price.toFixed(2)}</td>
                      <td style={{ border: '1px solid #999', padding: '5px 8px', textAlign: 'right' }}>{i.sub_total.toFixed(2)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={4} style={{ border: '1px solid #999', padding: '5px 8px', textAlign: 'right', fontWeight: 700 }}>Total returned</td>
                    <td style={{ border: '1px solid #999', padding: '5px 8px', textAlign: 'right', fontWeight: 700 }}>{r.total.toFixed(2)}</td>
                  </tr>
                </tbody>
              </table>
              <p style={{ fontSize: 13, marginTop: 12 }}>
                Reason: {r.reason}<br />
                Settlement: {SETTLEMENTS[r.settlement] || r.settlement}{r.note ? <><br />Note: {r.note}</> : null}<br />
                Returned by: {r.returned_by}
              </p>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 48, fontSize: 13 }}>
                <div style={{ borderTop: '1px solid #333', paddingTop: 4, width: 200, textAlign: 'center' }}>Returned by (shop)</div>
                <div style={{ borderTop: '1px solid #333', paddingTop: 4, width: 200, textAlign: 'center' }}>Received by (supplier)</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {modal && info && (
        <PurchaseReturnModal info={info} mode={modal} onClose={() => setModal(null)}
          onDone={() => { setModal(null); setReload(n => n + 1) }} />
      )}

      {/* Hidden thermal print trigger */}
      <PrintReceipt
        customer={{ customer_name: purchase.supplier_name }}
        cart={purchase.details.map(d => ({
          product_name: d.product_name,
          qty: d.qty,
          price: d.unit_price,
          taxAmount: 0,
          packet_size: d.packet_size,
          measurement_units: d.measurement_unit,
          attributes: d.attributes,
        }))}
        subtotal={purchase.grand_total}
        discount={0}
        grandTotal={purchase.grand_total}
        paidAmount={purchase.grand_total}
        changeAmount={0}
        orderNo={mark ? `${purchase.purchase_order_number} (${mark.text})` : purchase.purchase_order_number}
        orderDate={purchase.datetime}
        salesPerson={purchase.purchase_by}
      />
    </div>
  )
}