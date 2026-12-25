'use client'

import React from 'react'
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import type { DueKind, DueRow } from './actions/DueActions'

const s = StyleSheet.create({
  page: { padding: 28, fontSize: 9, fontFamily: 'Helvetica', color: '#111' },
  title: { fontSize: 16, fontFamily: 'Helvetica-Bold' },
  sub: { fontSize: 9, color: '#555', marginTop: 2, marginBottom: 12 },
  kpis: { flexDirection: 'row', marginBottom: 12 },
  kpi: { flex: 1, border: '1pt solid #ddd', borderRadius: 4, padding: 6, marginRight: 6 },
  kpiLabel: { fontSize: 7, color: '#666', textTransform: 'uppercase' },
  kpiValue: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginTop: 2 },
  h2: { fontSize: 10, fontFamily: 'Helvetica-Bold', marginBottom: 4, marginTop: 4 },
  row: { flexDirection: 'row', borderBottom: '0.5pt solid #e5e5e5', paddingVertical: 3 },
  head: { flexDirection: 'row', backgroundColor: '#f1f5f9', borderBottom: '1pt solid #999', paddingVertical: 4, fontFamily: 'Helvetica-Bold' },
  total: { flexDirection: 'row', borderTop: '1pt solid #333', paddingVertical: 4, fontFamily: 'Helvetica-Bold' },
  footer: { position: 'absolute', bottom: 16, left: 28, right: 28, fontSize: 7, color: '#888', flexDirection: 'row', justifyContent: 'space-between' },
})

const money = (n: number) => n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const days = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))
const d = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

export default function DuesPDF({ rows, kind, company, scopeLabel, filter, currency, showShop }: {
  rows: DueRow[]; kind: DueKind; company: string; scopeLabel: string; filter: string; currency: string; showShop: boolean
}) {
  const isCustomer = kind === 'customer'
  const title = isCustomer ? 'Customer dues (to receive)' : 'Supplier dues (to pay)'
  const totalDue = rows.reduce((t, r) => t + r.due, 0)
  const byParty = new Map<string, { name: string; phone: string; count: number; due: number }>()
  for (const r of rows) {
    const k = `${r.shop_id}:${r.party_id}:${r.party_name}`
    const p = byParty.get(k) ?? { name: r.party_name, phone: r.party_phone, count: 0, due: 0 }
    p.count++; p.due += r.due
    byParty.set(k, p)
  }
  const parties = Array.from(byParty.values()).sort((a, b) => b.due - a.due)
  const over30 = rows.filter(r => r.due > 0 && days(r.date) > 30).reduce((t, r) => t + r.due, 0)

  return (
    <Document title={title}>
      <Page size="A4" style={s.page}>
        <Text style={s.title}>{company ? `${company} — ` : ''}{title}</Text>
        <Text style={s.sub}>{scopeLabel}{filter ? ` · ${filter}` : ''} · Printed {new Date().toLocaleString()}</Text>

        <View style={s.kpis}>
          <View style={s.kpi}><Text style={s.kpiLabel}>{isCustomer ? 'Total to receive' : 'Total to pay'}</Text><Text style={s.kpiValue}>{currency} {money(totalDue)}</Text></View>
          <View style={s.kpi}><Text style={s.kpiLabel}>{isCustomer ? 'Customers' : 'Suppliers'}</Text><Text style={s.kpiValue}>{parties.length}</Text></View>
          <View style={s.kpi}><Text style={s.kpiLabel}>{isCustomer ? 'Invoices' : 'Purchases'}</Text><Text style={s.kpiValue}>{rows.length}</Text></View>
          <View style={[s.kpi, { marginRight: 0 }]}><Text style={s.kpiLabel}>Older than 30 days</Text><Text style={s.kpiValue}>{currency} {money(over30)}</Text></View>
        </View>

        <Text style={s.h2}>By {isCustomer ? 'customer' : 'supplier'}</Text>
        <View style={s.head}>
          <Text style={{ flex: 3 }}>{isCustomer ? 'Customer' : 'Supplier'}</Text><Text style={{ flex: 2 }}>Phone</Text>
          <Text style={{ flex: 1, textAlign: 'right' }}>Count</Text><Text style={{ flex: 2, textAlign: 'right' }}>Due</Text>
        </View>
        {parties.map((p, i) => (
          <View key={i} style={s.row} wrap={false}>
            <Text style={{ flex: 3 }}>{p.name}</Text><Text style={{ flex: 2 }}>{p.phone || '—'}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{p.count}</Text><Text style={{ flex: 2, textAlign: 'right' }}>{money(p.due)}</Text>
          </View>
        ))}

        <Text style={[s.h2, { marginTop: 12 }]}>{isCustomer ? 'Invoices' : 'Purchases'}</Text>
        <View style={s.head} fixed>
          <Text style={{ width: 58 }}>Date</Text>
          <Text style={{ flex: 2 }}>{isCustomer ? 'Invoice' : 'Purchase'}</Text>
          <Text style={{ flex: 2.6 }}>{isCustomer ? 'Customer' : 'Supplier'}</Text>
          {showShop && <Text style={{ flex: 1.4 }}>Franchise</Text>}
          <Text style={{ flex: 1.3, textAlign: 'right' }}>Total</Text>
          <Text style={{ flex: 1.3, textAlign: 'right' }}>Paid</Text>
          <Text style={{ flex: 1.3, textAlign: 'right' }}>Due</Text>
          <Text style={{ width: 34, textAlign: 'right' }}>Days</Text>
        </View>
        {rows.map(r => (
          <View key={`${r.kind}:${r.id}`} style={s.row} wrap={false}>
            <Text style={{ width: 58 }}>{d(r.date)}</Text>
            <Text style={{ flex: 2 }}>{r.number}</Text>
            <View style={{ flex: 2.6, paddingRight: 4 }}>
              <Text>{r.party_name}</Text>
              {r.party_phone ? <Text style={{ fontSize: 7, color: '#666' }}>{r.party_phone}</Text> : null}
            </View>
            {showShop && <Text style={{ flex: 1.4 }}>{r.shop_name}</Text>}
            <Text style={{ flex: 1.3, textAlign: 'right' }}>{money(r.total)}</Text>
            <Text style={{ flex: 1.3, textAlign: 'right' }}>{money(r.paid_at_start + r.received_later)}</Text>
            <Text style={{ flex: 1.3, textAlign: 'right', fontFamily: 'Helvetica-Bold' }}>{r.due > 0 ? money(r.due) : 'Cleared'}</Text>
            <Text style={{ width: 34, textAlign: 'right' }}>{r.due > 0 ? days(r.date) : ''}</Text>
          </View>
        ))}
        <View style={s.total}>
          <Text style={{ flex: 1 }}>Total due ({rows.length})</Text>
          <Text style={{ textAlign: 'right' }}>{currency} {money(totalDue)}</Text>
        </View>

        <View style={s.footer} fixed>
          <Text>{company} — {title}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}
