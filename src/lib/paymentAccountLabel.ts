/** "Easypaisa — Shop main · 03451234567" / "Bank — Meezan Bank · PK36MEZN…" */
export function paymentAccountLabel(a: { type: string; title: string; account_no: string; holder_name?: string }): string {
  const kind = a.type === 'easypaisa' ? 'Easypaisa' : 'Bank'
  const holder = a.holder_name ? ` (${a.holder_name})` : ''
  return `${kind} — ${a.title} · ${a.account_no}${holder}`.slice(0, 255)
}
