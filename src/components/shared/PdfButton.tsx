'use client'

import React, { useState } from 'react'

/**
 * "Download PDF" button that builds the PDF only when clicked.
 *
 * <PDFDownloadLink> from @react-pdf renders the whole PDF in the background on
 * every re-render — on big reports that made the page very slow, and changing
 * a filter while it was still rendering crashed the page.
 */
export default function PdfButton({ make, fileName, className = 'rpt-btn rpt-btn-pdf', label = 'Download PDF' }: {
  make: () => React.ReactElement
  fileName: string
  className?: string
  label?: string
}) {
  const [busy, setBusy] = useState(false)
  const click = async () => {
    if (busy) return
    setBusy(true)
    try {
      const { pdf } = await import('@react-pdf/renderer')
      const blob = await pdf(make() as any).toBlob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (err) {
      console.error('PDF failed', err)
      alert('Could not create the PDF. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button type="button" className={className} onClick={click} disabled={busy}>
      {busy ? <><i className="fa fa-spinner fa-spin" style={{ marginRight: 6 }} />Preparing…</> : <><i className="fa fa-file-pdf-o" style={{ marginRight: 6 }} />{label}</>}
    </button>
  )
}
