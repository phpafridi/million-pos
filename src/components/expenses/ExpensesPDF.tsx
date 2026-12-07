'use client'

import React from 'react'
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import type { ExpenseRow } from './actions/ExpenseActions'
import { EXPENSE_PAYMENT_METHODS } from '@/lib/expenses'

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

export default function ExpensesPDF({ rows, company, scopeLabel, start, end, tag, search, currency, showShop }: {
  rows: ExpenseRow[]; company: string; scopeLabel: string; start: string; end: string; tag: string; search: string; currency: string; showShop: boolean
}) {
  const total = rows.reduce((t, r) => t + r.amount, 0)
  const byTag = new Map<string, { amount: number; count: number }>()
  for (const r of rows) {
    const b = byTag.get(r.tag) ?? { amount: 0, count: 0 }
    b.amount += r.amount; b.count++
    byTag.set(r.tag, b)
  }
  const tags = Array.from(byTag.entries()).sort((a, b) => b[1].amount - a[1].amount)
  const days = Math.max(1, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000) + 1)

  return (
    <Document title={`Expenses ${start} to ${end}`}>
      <Page size="A4" style={s.page}>
        <Text style={s.title}>{company ? `${company} — ` : ''}Expenses</Text>
        <Text style={s.sub}>
          {scopeLabel} · {start} to {end}{tag ? ` · Tag: ${tag}` : ''}{search ? ` · Search: ${search}` : ''} · Printed {new Date().toLocaleString()}
        </Text>

        <View style={s.kpis}>
          <View style={s.kpi}><Text style={s.kpiLabel}>Total expenses</Text><Text style={s.kpiValue}>{currency} {money(total)}</Text></View>
          <View style={s.kpi}><Text style={s.kpiLabel}>Entries</Text><Text style={s.kpiValue}>{rows.length}</Text></View>
          <View style={s.kpi}><Text style={s.kpiLabel}>Average per day</Text><Text style={s.kpiValue}>{currency} {money(total / days)}</Text></View>
          <View style={[s.kpi, { marginRight: 0 }]}><Text style={s.kpiLabel}>Biggest tag</Text><Text style={s.kpiValue}>{tags[0]?.[0] ?? '—'}</Text></View>
        </View>

        <Text style={s.h2}>By tag</Text>
        <View style={s.head}>
          <Text style={{ flex: 3 }}>Tag</Text><Text style={{ flex: 1, textAlign: 'right' }}>Entries</Text>
          <Text style={{ flex: 2, textAlign: 'right' }}>Amount</Text><Text style={{ flex: 1, textAlign: 'right' }}>Share</Text>
        </View>
        {tags.map(([name, b]) => (
          <View key={name} style={s.row}>
            <Text style={{ flex: 3 }}>{name}</Text><Text style={{ flex: 1, textAlign: 'right' }}>{b.count}</Text>
            <Text style={{ flex: 2, textAlign: 'right' }}>{money(b.amount)}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{total > 0 ? ((b.amount / total) * 100).toFixed(1) : '0.0'}%</Text>
          </View>
        ))}

        <Text style={[s.h2, { marginTop: 12 }]}>All expenses</Text>
        <View style={s.head} fixed>
          <Text style={{ width: 58 }}>Date</Text>
          <Text style={{ flex: 3 }}>Description</Text>
          <Text style={{ flex: 1.4 }}>Tag</Text>
          <Text style={{ flex: 1.2 }}>Paid by</Text>
          {showShop && <Text style={{ flex: 1.4 }}>Franchise</Text>}
          <Text style={{ flex: 1.4, textAlign: 'right' }}>Amount</Text>
        </View>
        {rows.map(r => (
          <View key={r.expense_id} style={s.row} wrap={false}>
            <Text style={{ width: 58 }}>{r.expense_date}</Text>
            <View style={{ flex: 3, paddingRight: 4 }}>
              <Text>{r.title}</Text>
              {r.note ? <Text style={{ fontSize: 7, color: '#666' }}>{r.note}</Text> : null}
            </View>
            <Text style={{ flex: 1.4 }}>{r.tag}</Text>
            <Text style={{ flex: 1.2 }}>{EXPENSE_PAYMENT_METHODS[r.payment_method] || r.payment_method}</Text>
            {showShop && <Text style={{ flex: 1.4 }}>{r.shop_name}</Text>}
            <Text style={{ flex: 1.4, textAlign: 'right' }}>{money(r.amount)}</Text>
          </View>
        ))}
        <View style={s.total}>
          <Text style={{ flex: 1 }}>Total ({rows.length} entries)</Text>
          <Text style={{ textAlign: 'right' }}>{currency} {money(total)}</Text>
        </View>

        <View style={s.footer} fixed>
          <Text>{company} — Expenses {start} to {end}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}
