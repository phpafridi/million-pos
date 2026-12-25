'use client'
import React, { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import FetchPurchaseHistory from '../ManagePurchase/actions/FetchPurchaseHistory'
import { hasPermission } from '@/lib/clientPermissions'
import Link from 'next/link'
import { STATUS_LABEL } from '@/lib/purchaseReturn'

const STATUS_STYLE: Record<string, { bg: string; fg: string }> = {
  active: { bg: '#dcfce7', fg: '#166534' },
  partly_returned: { bg: '#fef3c7', fg: '#92400e' },
  returned: { bg: '#fed7aa', fg: '#9a3412' },
  cancelled: { bg: '#fee2e2', fg: '#991b1b' },
}

type Purchase = {
  purchase_id: number
  purchase_order_number: string
  supplier_name: string
  grand_total: number
  returned_amount: number
  net_total: number
  due_amount: number
  status: string
  purchase_ref: string
  purchase_by: string
  createdAt: string
  details: {
    product_name: string
    qty: number
    unit_price: number
    sub_total: number
  }[]
}

export default function PurchaseHistory() {
  const { data: session } = useSession()
  const canView = hasPermission(session, 'action:view-purchase-invoice', 'view')
  // 'edit' kind: Head Office never edits purchases — that's franchise-level work.
  const canEdit = hasPermission(session, 'action:edit-purchase', 'edit')
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [loading, setLoading] = useState(true)

  // ✅ Pagination + Search + Show All state
  const [currentPage, setCurrentPage] = useState(1)
  const [search, setSearch] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')
  const itemsPerPage = 10

  useEffect(() => {
    const loadPurchases = async () => {
      const data = await FetchPurchaseHistory()
      const mapped = data.map((p: any) => ({
        ...p,
        createdAt: new Date(p.datetime).toLocaleString(),
      }))
      setPurchases(mapped)
      setLoading(false)
    }
    loadPurchases()
  }, [])

  // ✅ Search filter
  const filteredPurchases = purchases.filter((p) => {
    const q = search.toLowerCase()
    if (statusFilter && (p.status || 'active') !== statusFilter) return false
    return (
      p.purchase_order_number.toString().includes(q) ||
      p.supplier_name.toLowerCase().includes(q) ||
      p.purchase_by.toLowerCase().includes(q) ||
      p.createdAt.toLowerCase().includes(q)
    )
  })

  // ✅ Pagination logic
  const totalPages = Math.ceil(filteredPurchases.length / itemsPerPage)
  const paginatedPurchases = showAll
    ? filteredPurchases
    : filteredPurchases.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)

  return (
    <section className="content">
      <div className="row">
        <div className="col-md-12">
          <div className="box box-primary">
            <div className="box-header box-header-background with-border text-center">
              <h3 className="box-title">Purchase History</h3>
            </div>
            <div className="box-body">
              {/* ✅ Search + Show All */}
              <div className="flex flex-col md:flex-row items-center justify-between mb-4 gap-3">
                <input
                  type="text"
                  placeholder="Search by purchase no, supplier, date, or user..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setCurrentPage(1)
                  }}
                  className="form-control w-full md:w-1/3"
                />
                <select className="form-control" style={{ maxWidth: 200 }} value={statusFilter}
                  onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1) }}>
                  <option value="">All statuses</option>
                  {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button
                  className={`btn ${showAll ? 'btn-primary' : 'btn-default'}`}
                  onClick={() => setShowAll(!showAll)}
                >
                  {showAll ? 'Paginate' : 'Show All'}
                </button>
              </div>

              <table className="table table-striped table-bordered text-center datatable-buttons">
                <thead>
                  <tr>
                    <th>Sl</th>
                    <th>Purchase No.</th>
                    <th>Supplier Name</th>
                    <th>Purchase Date</th>
                    <th>Grand Total</th>
                    <th>Status</th>
                    <th>Purchase By</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8}>
                        <strong>Loading purchases...</strong>
                      </td>
                    </tr>
                  ) : paginatedPurchases.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <strong>There is no record to display</strong>
                      </td>
                    </tr>
                  ) : (
                    paginatedPurchases.map((p, idx) => (
                      <tr key={p.purchase_id}>
                        <td>{(currentPage - 1) * itemsPerPage + (idx + 1)}</td>
                        <td>
                          {canView ? (
                            <a href={`/dashboard/manage-purchase/invoice/${p.purchase_id}`}>
                              {p.purchase_order_number.includes('PUR') ? p.purchase_order_number : `PUR-${p.purchase_order_number}`}
                            </a>
                          ) : (
                            <span>{p.purchase_order_number.includes('PUR') ? p.purchase_order_number : `PUR-${p.purchase_order_number}`}</span>
                          )}
                        </td>
                        <td>{p.supplier_name}</td>
                        <td>{p.createdAt}</td>
                        <td>
                          {p.returned_amount > 0 ? (
                            <>
                              <b>{p.net_total.toFixed(2)}</b>
                              <div style={{ fontSize: 11, color: '#999' }}><s>{p.grand_total.toFixed(2)}</s> − {p.returned_amount.toFixed(2)} returned</div>
                            </>
                          ) : p.grand_total.toFixed(2)}
                          {p.due_amount > 0 && (
                            <div><span title="Still owed to the supplier" style={{ fontSize: 10.5, fontWeight: 700, color: '#b45309', background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 8, padding: '0 6px', whiteSpace: 'nowrap' }}>
                              Owed {p.due_amount.toFixed(2)}
                            </span></div>
                          )}
                        </td>
                        <td>
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 10, whiteSpace: 'nowrap',
                            background: (STATUS_STYLE[p.status] || STATUS_STYLE.active).bg, color: (STATUS_STYLE[p.status] || STATUS_STYLE.active).fg }}>
                            {STATUS_LABEL[p.status] || 'Active'}
                          </span>
                        </td>
                        <td>{p.purchase_by}</td>
                        <td>
                          {canView ? (
                            <Link href={`/dashboard/manage-purchase/invoice/${p.purchase_id}`}>
                              <span className="glyphicon glyphicon-search"></span>
                            </Link>
                          ) : (
                            <span className="glyphicon glyphicon-lock" title="No permission to view purchase invoices"></span>
                          )}
                          {canEdit && (p.status || 'active') === 'active' && (
                            <Link
                              href={`/dashboard/manage-purchase/purchase/edit/${p.purchase_id}`}
                              title="Edit this purchase (add forgotten items, correct quantities)"
                              style={{ marginLeft: 12 }}
                            >
                              <span className="glyphicon glyphicon-pencil"></span>
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>

              {/* ✅ Pagination controls (only show if not "Show All") */}
              {!loading && !showAll && filteredPurchases.length > itemsPerPage && (
                <div className="flex justify-center items-center mt-6 gap-3">
                  <button
                    className="btn btn-sm btn-default"
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage((prev) => prev - 1)}
                  >
                    Previous
                  </button>

                  {Array.from({ length: totalPages }, (_, idx) => (
                    <button
                      key={idx + 1}
                      className={`btn btn-sm ${currentPage === idx + 1 ? 'btn-primary' : 'btn-default'}`}
                      onClick={() => setCurrentPage(idx + 1)}
                    >
                      {idx + 1}
                    </button>
                  ))}

                  <button
                    className="btn btn-sm btn-default"
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage((prev) => prev + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
