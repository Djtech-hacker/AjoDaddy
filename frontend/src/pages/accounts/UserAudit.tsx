import { useState, useEffect, useRef } from 'react'
import { Modal } from '@/components/ui'
import { accountsApi } from '@/api/services'
import { useUIStore } from '@/stores/uiStore'
import dayjs from 'dayjs'
import StatementModal from '@/components/StatementModal'

const unwrap = (res: any) => res?.data?.data ?? res?.data
const money = (n: number) => '₦' + Number(n || 0).toLocaleString()
const nice = (v: string) => v ? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ') : ''
const when = (v: string) => v ? dayjs(v).format('D MMM YY, h:mm A') : ''
const SECTIONS: [string, string][] = [
  ['transactions', 'Transactions'], ['contributions', 'Contributions'], ['groups', 'Groups'], ['actions', 'Actions'],
  ['flags', 'Fraud flags'], ['disputes', 'Disputes'], ['tickets', 'Tickets'], ['logins', 'Logins'],
]
const Spin = () => (
  <div role="status" className="py-14 flex justify-center"><span className="w-9 h-9 rounded-full border-4 border-emerald-100 border-t-emerald-700 animate-spin" /></div>
)

// One customer's records and statement. Used on the Accounts and Admin pages.
export function UserRecordModal({ user, onClose }: { user: { id: string; name: string } | null; onClose: () => void }) {
  const { showToast } = useUIStore()
  const [audit, setAudit] = useState<any>(null)
  const [section, setSection] = useState('transactions')
  const [openId, setOpenId] = useState('')
  const [printing, setPrinting] = useState(false)
  const latest = useRef(0)

  useEffect(() => {
    // only the last user opened may fill the box
    const mine = ++latest.current
    setAudit(null); setSection('transactions'); setOpenId(''); setPrinting(false)
    if (!user) return
    accountsApi.getUserAudit(user.id)
      .then((res: any) => { if (mine === latest.current) setAudit(unwrap(res)) })
      .catch((err: any) => {
        if (mine !== latest.current) return
        showToast(err?.response?.data?.message || 'Could not load this user', 'error'); onClose()
      })
  }, [user?.id])

  const entries: any[] = audit?.sections?.[section] || []

  return (
    <>
      <Modal open={!!user && !printing} onClose={onClose} title={user ? user.name : 'User'} size="lg">
        {!audit ? <Spin /> : (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#0B3D2A] text-white p-4">
              <p className="text-[12px] text-emerald-100/80 break-words">@{audit.user.username}, {audit.user.email}</p>
              <p className="text-[26px] font-extrabold tabular-nums break-words">{money(audit.user.walletBalance)}</p>
              <p className="text-[12px] text-emerald-100/80">
                Locked {money(audit.user.lockedBalance)}. {nice(audit.user.status)}. {audit.user.kyc ? `KYC ${nice(audit.user.kyc).toLowerCase()}` : 'No KYC'}. Joined {dayjs(audit.user.createdAt).format('D MMM YYYY')}.
              </p>
            </div>

            <button type="button" onClick={() => setPrinting(true)} className="w-full h-10 rounded-xl border border-gray-200 bg-white text-[12px] font-semibold text-[#0B3D2A] hover:bg-gray-50">Print account statement</button>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {SECTIONS.map(([id, name]) => (
                <button key={id} onClick={() => { setSection(id); setOpenId('') }} aria-pressed={section === id}
                  className={`h-8 px-3 shrink-0 rounded-full border text-[12px] font-semibold ${section === id ? 'bg-[#0B3D2A] border-[#0B3D2A] text-white' : 'bg-white border-gray-200 text-gray-600'}`}>
                  {name} <span className="opacity-60">{audit.sections[id].length}</span>
                </button>
              ))}
            </div>

            <div className="max-h-[45vh] overflow-y-auto rounded-xl border border-gray-100">
              {entries.length === 0 ? <p className="p-8 text-center text-[12px] text-gray-500">Nothing here</p> : (
                <ul className="divide-y divide-gray-100">
                  {entries.map(e => (
                    <li key={e.id}>
                      <button onClick={() => setOpenId(openId === e.id ? '' : e.id)} aria-expanded={openId === e.id} className="w-full flex items-start gap-3 px-3 py-3 text-left hover:bg-gray-50">
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[12.5px] font-semibold text-gray-900">{nice(e.title)}</span>
                          <span className="block text-[11px] text-gray-500">{when(e.at)}</span>
                        </span>
                        <span className="shrink-0 text-right">
                          {e.amount !== undefined && <span className="block text-[13px] font-bold tabular-nums">{money(e.amount)}</span>}
                          {e.status && <span className="block text-[11px] text-gray-500">{nice(e.status)}</span>}
                        </span>
                      </button>
                      {openId === e.id && (
                        <dl className="mx-3 mb-3 rounded-lg bg-gray-50 p-3 space-y-1.5 text-[12px]">
                          {e.details.filter(([, v]: any) => v !== null && v !== undefined && v !== '').map(([k, v]: any) => (
                            <div key={k}><dt className="text-gray-500">{k}</dt><dd className="break-words text-gray-900">{String(v)}</dd></div>
                          ))}
                        </dl>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="text-[11px] text-gray-400">Newest entries only, up to 100 per section. Your view of this user is recorded.</p>
          </div>
        )}
      </Modal>
      {user && <StatementModal open={printing} onClose={() => setPrinting(false)} load={async () => unwrap(await accountsApi.getUserStatement(user.id))} />}
    </>
  )
}

export default function UserAudit() {
  const { showToast } = useUIStore()
  const [search, setSearch] = useState('')
  const [users, setUsers] = useState<any[] | null>(null)
  const [chosen, setChosen] = useState<any>(null)

  const find = async () => {
    setUsers(null)
    try { setUsers(unwrap(await accountsApi.findUsers(search.trim() || undefined)) || []) }
    catch (err: any) { setUsers([]); showToast(err?.response?.data?.message || 'Could not load users', 'error') }
  }
  useEffect(() => { find() }, [])

  return (
    <>
      <form onSubmit={e => { e.preventDefault(); find() }} className="flex gap-2">
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, username, email or phone" aria-label="Search users"
          className="flex-1 min-w-0 h-11 rounded-xl border border-gray-200 bg-white px-3 text-[13px] outline-none focus:border-emerald-500" />
        <button className="h-11 px-5 rounded-xl bg-[#0B3D2A] text-white text-[12px] font-semibold">Search</button>
      </form>

      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        {users === null ? <Spin /> : users.length === 0 ? <p className="p-10 text-center text-[13px] text-gray-500">No users found</p> : (
          <ul className="divide-y divide-gray-100">
            {users.map(u => (
              <li key={u.id}>
                <button onClick={() => setChosen(u)} className="w-full flex items-center gap-3 px-4 sm:px-5 py-3.5 text-left hover:bg-gray-50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-gray-900">{u.name}</span>
                    <span className="block truncate text-[12px] text-gray-500">@{u.username}, {u.email}</span>
                  </span>
                  <span className="shrink-0 text-[14px] font-bold tabular-nums text-gray-900">{money(u.walletBalance)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <UserRecordModal user={chosen} onClose={() => setChosen(null)} />
    </>
  )
}