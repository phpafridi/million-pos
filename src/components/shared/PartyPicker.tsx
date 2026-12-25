'use client'

import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { QuickAddCustomer, QuickAddSupplier } from './actions/QuickAddActions'
import type { QuickParty } from './actions/QuickAddActions'

export type PickerItem = { id: number; name: string; phone?: string; sub?: string }

/**
 * Searchable customer / supplier picker with "+ New" that opens a small popup
 * to add one on the spot. Type a name or phone to filter.
 */
const PartyPicker = forwardRef<HTMLInputElement, {
  kind: 'customer' | 'supplier'
  items: PickerItem[]
  value: number | null
  onChange: (id: number) => void
  onAdded: (p: QuickParty) => void      // the new (or matching) one — add it to your list and select it
  overrideShopId?: number
  placeholder?: string
  className?: string
  style?: React.CSSProperties
}>(function PartyPicker({ kind, items, value, onChange, onAdded, overrideShopId, placeholder, className, style }, ref) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [hi, setHi] = useState(0)
  const [adding, setAdding] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const selected = items.find(i => i.id === value) || null
  const word = kind === 'customer' ? 'customer' : 'supplier'

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const matches = useMemo(() => {
    const q = text.trim().toLowerCase()
    const list = q ? items.filter(i => i.name.toLowerCase().includes(q) || (i.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '\u0000')) : items
    return list.slice(0, 40)
  }, [items, text])

  const pick = (id: number) => { onChange(id); setOpen(false); setText('') }

  return (
    <div ref={box} style={{ position: 'relative', display: 'flex', gap: 6, flex: 1, ...style }}>
      <input
        ref={ref}
        className={className}
        style={{ flex: 1, minWidth: 0 }}
        value={open ? text : (selected?.name ?? '')}
        placeholder={open ? `Search name or phone…` : (placeholder || `Select ${word}…`)}
        onFocus={e => { setOpen(true); setText(''); setHi(0); e.target.select() }}
        onChange={e => { setText(e.target.value); setOpen(true); setHi(0) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, matches.length)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter') {
            e.preventDefault()
            if (hi < matches.length && matches[hi]) pick(matches[hi].id)
            else { setAdding(text.trim()); setOpen(false) }
          } else if (e.key === 'Escape') { setOpen(false); (e.target as HTMLInputElement).blur() }
        }}
      />
      <button type="button" className="btn btn-sm btn-success" title={`Add a new ${word}`} style={{ whiteSpace: 'nowrap', fontWeight: 700 }}
        onClick={() => { setAdding(open ? text.trim() : ''); setOpen(false) }}>
        <i className="fa fa-plus" /> New
      </button>

      {open && (
        <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50, marginTop: 2, background: '#fff', border: '1px solid #d1d5db', borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.15)', maxHeight: 280, overflowY: 'auto', textAlign: 'left' }}>
          {matches.map((m, i) => (
            <div key={m.id} onMouseDown={e => { e.preventDefault(); pick(m.id) }} onMouseEnter={() => setHi(i)}
              style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 13, color: '#111827', background: i === hi ? '#eef2ff' : m.id === value ? '#f0fdf4' : '#fff', borderBottom: '1px solid #f3f4f6' }}>
              <b style={{ fontWeight: 600 }}>{m.name}</b>
              {(m.phone || m.sub) && <span style={{ color: '#6b7280', fontSize: 11.5, marginLeft: 6 }}>{[m.phone, m.sub].filter(Boolean).join(' · ')}</span>}
            </div>
          ))}
          {matches.length === 0 && <div style={{ padding: '8px 10px', fontSize: 12.5, color: '#6b7280' }}>No {word} found.</div>}
          <div onMouseDown={e => { e.preventDefault(); setAdding(text.trim()); setOpen(false) }} onMouseEnter={() => setHi(matches.length)}
            style={{ padding: '8px 10px', cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#15803d', background: hi === matches.length ? '#ecfdf5' : '#fff' }}>
            <i className="fa fa-plus-circle" /> Add {text.trim() ? `"${text.trim()}"` : `a new ${word}`}
          </div>
        </div>
      )}

      {adding !== null && (
        <QuickAddModal kind={kind} initialName={adding} overrideShopId={overrideShopId}
          onClose={() => setAdding(null)}
          onSaved={p => { setAdding(null); onAdded(p) }} />
      )}
    </div>
  )
})

export default PartyPicker

function QuickAddModal({ kind, initialName, overrideShopId, onClose, onSaved }: {
  kind: 'customer' | 'supplier'; initialName: string; overrideShopId?: number
  onClose: () => void; onSaved: (p: QuickParty) => void
}) {
  const looksLikePhone = /^[\d+\-\s]{7,}$/.test(initialName)
  const [name, setName] = useState(looksLikePhone ? '' : initialName)
  const [phone, setPhone] = useState(looksLikePhone ? initialName : '')
  const [company, setCompany] = useState('')
  const [address, setAddress] = useState('')
  const [saving, setSaving] = useState(false)
  const isCustomer = kind === 'customer'

  const save = async () => {
    if (name.trim().length < 2) return toast.error(`Enter the ${kind} name`)
    setSaving(true)
    const res = isCustomer
      ? await QuickAddCustomer({ name, phone, address }, overrideShopId)
      : await QuickAddSupplier({ name, company, phone, address }, overrideShopId)
    setSaving(false)
    if (!res.success) return toast.error(res.message)
    toast.success(res.party.existed ? `${res.party.name} already has this phone number — selected them` : `${res.party.name} added and selected`)
    onSaved(res.party)
  }

  const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: .4, marginBottom: 4, display: 'block' }
  const input = 'form-control'

  // Rendered on <body> so it never sits inside the sale / purchase form.
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 10000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 90 }}
      onMouseDown={e => { if (e.target === e.currentTarget && !saving) onClose() }}>
      <div style={{ background: '#fff', borderRadius: 10, width: '94%', maxWidth: 400, boxShadow: '0 20px 50px rgba(0,0,0,.3)', textAlign: 'left', color: '#111827' }}
        onKeyDown={e => { if (e.key === 'Escape' && !saving) onClose() }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <b style={{ fontSize: 15 }}><i className={`fa ${isCustomer ? 'fa-user-plus' : 'fa-truck'}`} style={{ marginRight: 7 }} />New {kind}</b>
          <button type="button" className="close" onClick={onClose} disabled={saving}>&times;</button>
        </div>
        <form style={{ padding: 16, display: 'grid', gap: 10 }} onSubmit={e => { e.preventDefault(); e.stopPropagation(); save() }}>
          <div><span style={label}>Name *</span>
            <input className={input} value={name} maxLength={100} autoFocus={!looksLikePhone} onChange={e => setName(e.target.value)} /></div>
          {!isCustomer && (
            <div><span style={label}>Company (optional)</span>
              <input className={input} value={company} maxLength={100} onChange={e => setCompany(e.target.value)} /></div>
          )}
          <div><span style={label}>Phone {isCustomer ? '(recommended)' : '(optional)'}</span>
            <input className={input} value={phone} maxLength={30} inputMode="tel" autoFocus={looksLikePhone} placeholder="03xx xxxxxxx" onChange={e => setPhone(e.target.value)} /></div>
          <div><span style={label}>Address (optional)</span>
            <input className={input} value={address} maxLength={500} onChange={e => setAddress(e.target.value)} /></div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-default" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-success" disabled={saving}>
              {saving ? <><i className="fa fa-spinner fa-spin" /> Saving…</> : <><i className="fa fa-check" /> Save &amp; select</>}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
