import { useState } from 'react'
import { Modal, Button } from '@/components/ui'
import { useUIStore } from '@/stores/uiStore'
import dayjs from 'dayjs'

// Account statement: pick the dates, then print it (or "Save as PDF" in the print window).
// Used by customers on the Wallet page and by staff on a customer's record.

export type StatementRow = {
  createdAt: string; type: string; status: string; amount: number
  description?: string | null; reference?: string | null; direction?: string
}
export type StatementData = {
  person: { name: string; username?: string; email?: string; balance: number }
  rows: StatementRow[]
  truncated?: boolean
}

const LOGO = 'https://res.cloudinary.com/dmjakrnby/image/upload/v1793386985/Tareva_Green_Leaf_Logo_mrzfsd.png'
const CREDIT = ['WALLET_FUNDING', 'PAYOUT', 'REFUND', 'REVERSAL']

const esc = (x: any) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const money = (n: number) => '₦' + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nice = (v: string) => v ? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ') : ''
const isCredit = (r: StatementRow) => r.type === 'ADJUSTMENT' ? r.direction !== 'DEBIT' : CREDIT.includes(r.type)
// a withdrawal leaves the wallet at once; if it fails it comes back as its own refund line
const counts = (r: StatementRow) => r.type === 'WITHDRAWAL' || r.status === 'COMPLETED' || r.status === 'REVERSED'

export function statementHtml(data: StatementData, from: string, to: string) {
  const start = dayjs(from).startOf('day').valueOf()
  const end = dayjs(to).endOf('day').valueOf()
  const rows = data.rows
    .filter(r => { const t = dayjs(r.createdAt).valueOf(); return t >= start && t <= end })
    .sort((a, b) => dayjs(a.createdAt).valueOf() - dayjs(b.createdAt).valueOf())

  // add in kobo so long lists never drift
  const total = (credit: boolean) => rows.filter(r => counts(r) && isCredit(r) === credit).reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100
  const body = rows.map(r => '<tr class="' + (counts(r) ? '' : 'off') + '">' +
    '<td class="d">' + esc(dayjs(r.createdAt).format('D MMM YYYY')) + '<small>' + esc(dayjs(r.createdAt).format('h:mm A')) + '</small></td>' +
    '<td>' + esc(r.description || nice(r.type)) + '<small>' + esc(r.reference) + '</small></td>' +
    '<td>' + esc(r.status === 'COMPLETED' ? 'Successful' : nice(r.status)) + '</td>' +
    '<td class="n">' + (isCredit(r) ? esc(money(r.amount)) : '') + '</td>' +
    '<td class="n">' + (isCredit(r) ? '' : esc(money(r.amount))) + '</td></tr>').join('')

  const p = data.person
  return { count: rows.length, html:
    '<!doctype html><html><head><meta charset="utf-8"><title>TAREVA statement ' + esc(p.username) + ' ' + esc(from) + ' to ' + esc(to) + '</title><style>' +
    '@page{size:A4;margin:14mm}*{box-sizing:border-box}' +
    'body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#111;font-size:11px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
    '.top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #0B3D2A;padding-bottom:10px}' +
    '.top img{height:60px}h1{margin:0;font-size:18px;color:#0B3D2A;text-align:right}.top p{margin:3px 0 0;text-align:right;color:#555}' +
    '.who{margin:14px 0;line-height:1.6}.who b{font-size:14px}' +
    '.sum{display:flex;gap:10px;margin-bottom:14px}.sum div{flex:1;background:#F3F7F4;border-radius:8px;padding:9px 11px;color:#555}.sum b{display:block;margin-top:3px;font-size:15px;color:#111}' +
    'table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{page-break-inside:avoid}' +
    'th{background:#0B3D2A;color:#fff;text-align:left;padding:7px 6px;font-size:10.5px}td{padding:7px 6px;border-bottom:1px solid #e5e5e5;vertical-align:top;overflow-wrap:anywhere}' +
    'small{display:block;color:#888;font-size:9px;margin-top:2px}.d{white-space:nowrap}.n{text-align:right;white-space:nowrap;font-weight:600}' +
    '.off td{color:#999}.off .n{font-weight:400;text-decoration:line-through}' +
    '.foot{margin-top:14px;color:#777;line-height:1.7;font-size:10px}' +
    '</style></head><body>' +
    '<div class="top"><img id="lg" src="' + LOGO + '" alt="TAREVA"><div><h1>Account statement</h1><p>' +
    esc(dayjs(from).format('D MMM YYYY')) + ' to ' + esc(dayjs(to).format('D MMM YYYY')) + '</p></div></div>' +
    '<div class="who"><b>' + esc(p.name) + '</b><br>' + (p.username ? '@' + esc(p.username) + '<br>' : '') + esc(p.email) + '</div>' +
    '<div class="sum"><div>Money in<b>' + esc(money(total(true))) + '</b></div><div>Money out<b>' + esc(money(total(false))) + '</b></div>' +
    '<div>Wallet balance today<b>' + esc(money(p.balance)) + '</b></div></div>' +
    '<table><thead><tr><th>Date</th><th>Details</th><th>Status</th><th class="n">Money in</th><th class="n">Money out</th></tr></thead><tbody>' + body + '</tbody></table>' +
    '<div class="foot">' + rows.length + ' transaction' + (rows.length === 1 ? '' : 's') + '. Crossed-out amounts are not counted in the totals. ' +
    'A withdrawal that failed is shown as money out, with the returned money as a refund.<br>' +
    (data.truncated ? 'This account is very long, so the oldest transactions are not included.<br>' : '') +
    'Generated on ' + esc(dayjs().format('D MMM YYYY h:mm A')) + '. A printed copy can be edited, so confirm important payments with TAREVA.</div>' +
    '</body></html>' }
}

function printHtml(html: string, onFail: () => void) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const doc = frame.contentWindow?.document
  if (!doc) { frame.remove(); onFail(); return }
  doc.open(); doc.write(html); doc.close()
  let done = false
  const go = () => {
    if (done) return
    done = true
    try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { onFail() }
    setTimeout(() => frame.remove(), 60000)
  }
  const img = doc.getElementById('lg') as HTMLImageElement | null
  if (img && !img.complete) { img.onload = go; img.onerror = go; setTimeout(go, 4000) }
  else setTimeout(go, 300)
}

const today = () => dayjs().format('YYYY-MM-DD')
const RANGES: [string, () => string][] = [
  ['This month', () => dayjs().startOf('month').format('YYYY-MM-DD')],
  ['Last 3 months', () => dayjs().subtract(3, 'month').format('YYYY-MM-DD')],
  ['This year', () => dayjs().startOf('year').format('YYYY-MM-DD')],
]

export default function StatementModal({ open, onClose, load }: { open: boolean; onClose: () => void; load: () => Promise<StatementData> }) {
  const { showToast } = useUIStore()
  const [from, setFrom] = useState(RANGES[1][1])
  const [to, setTo] = useState(today)
  const [busy, setBusy] = useState(false)

  const print = async () => {
    if (!from || !to || from > to) { showToast('Choose a start date that is before the end date', 'error'); return }
    setBusy(true)
    try {
      const { html, count } = statementHtml(await load(), from, to)
      if (!count) showToast('No transactions between those dates', 'error')
      else printHtml(html, () => showToast('Could not open the print window', 'error'))
    } catch (err: any) {
      showToast(err?.response?.data?.message || 'Could not make the statement', 'error')
    } finally { setBusy(false) }
  }

  const field = 'mt-1 w-full min-w-0 h-11 rounded-lg border border-gray-200 bg-white px-3 text-[13px] text-gray-900 outline-none focus:border-emerald-600'
  return (
    <Modal open={open} onClose={onClose} title="Account statement" size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={print} loading={busy}>Print statement</Button></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {RANGES.map(([name, start]) => {
            const on = from === start() && to === today()
            return (
              <button key={name} type="button" aria-pressed={on} onClick={() => { setFrom(start()); setTo(today()) }}
                className={`h-8 px-3 rounded-full border text-[12px] font-semibold ${on ? 'bg-[#0B3D2A] border-[#0B3D2A] text-white' : 'bg-white border-gray-200 text-gray-600'}`}>{name}</button>
            )
          })}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-[12px] font-semibold text-gray-600">From<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} className={field} /></label>
          <label className="text-[12px] font-semibold text-gray-600">To<input type="date" value={to} min={from} max={today()} onChange={e => setTo(e.target.value)} className={field} /></label>
        </div>
        <p className="text-[12px] text-gray-500">To keep a copy, choose "Save as PDF" in the print window.</p>
      </div>
    </Modal>
  )
}