import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CalendarClock,
  Clock,
  FileText,
  Pencil,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { useT } from '../lib/i18n'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import {
  addScheduledPost,
  DRAFTS_UPDATED_EVENT,
  listSavedDrafts,
  listScheduledPosts,
  removeSavedDraft,
  removeScheduledPost,
  saveLocalDraft,
  updateScheduledPost,
  type SavedDraft,
  type ScheduledPost,
} from '../lib/scheduledPosts'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useComposerUiStore } from '../lib/store/useComposerUiStore'
import { useNostrStore } from '../lib/store/useNostrStore'

function toDatetimeLocalValue(unixSec: number): string {
  const d = new Date(unixSec * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function DraftsPage() {
  const t = useT()
  const navigate = useNavigate()
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const publishNote = useNostrStore((s) => s.publishNote)
  const setToast = useNostrStore((s) => s.setToast)

  const [activeTab, setActiveTab] = useState<'scheduled' | 'drafts'>('scheduled')
  const [scheduled, setScheduled] = useState<ScheduledPost[]>(() => listScheduledPosts(pubkey))
  const [drafts, setDrafts] = useState<SavedDraft[]>(() => listSavedDrafts(pubkey))
  const [editingScheduledId, setEditingScheduledId] = useState<string | null>(null)
  const [editScheduledText, setEditScheduledText] = useState('')
  const [editScheduledAt, setEditScheduledAt] = useState('')
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null)
  const [editDraftText, setEditDraftText] = useState('')
  const [schedulingDraftId, setSchedulingDraftId] = useState<string | null>(null)
  const [draftScheduleAt, setDraftScheduleAt] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const refresh = () => {
      setScheduled(listScheduledPosts(pubkey))
      setDrafts(listSavedDrafts(pubkey))
    }
    refresh()
    window.addEventListener(DRAFTS_UPDATED_EVENT, refresh)
    return () => window.removeEventListener(DRAFTS_UPDATED_EVENT, refresh)
  }, [pubkey])

  const handlePublishNow = async (
    id: string,
    text: string,
    kind: 'scheduled' | 'draft',
  ) => {
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    if (containsNsecSecret(text)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }
    setError(null)
    setBusyId(id)
    try {
      await publishNote({ content: text })
      if (kind === 'scheduled') {
        setScheduled(removeScheduledPost(id, pubkey))
      } else {
        setDrafts(removeSavedDraft(id, pubkey))
      }
      setToast('Published to relays!')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish post')
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveScheduledEdit = (id: string) => {
    if (containsNsecSecret(editScheduledText)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }
    const ts = Math.floor(new Date(editScheduledAt).getTime() / 1000)
    if (!editScheduledAt || !Number.isFinite(ts) || ts <= Math.floor(Date.now() / 1000)) {
      setError('Scheduled time must be in the future')
      return
    }
    const updated = updateScheduledPost(id, pubkey, {
      text: editScheduledText,
      scheduledFor: ts,
    })
    if (!updated) {
      setError('Could not update scheduled post')
      return
    }
    setError(null)
    setEditingScheduledId(null)
    setScheduled(listScheduledPosts(pubkey))
    setToast('Scheduled post updated')
  }

  const handleSaveDraftEdit = (id: string) => {
    if (containsNsecSecret(editDraftText)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }
    const updated = saveLocalDraft(editDraftText, pubkey, id)
    if (!updated) {
      setError('Draft cannot be empty')
      return
    }
    setError(null)
    setEditingDraftId(null)
    setDrafts(listSavedDrafts(pubkey))
    setToast('Draft saved')
  }

  const handlePromoteDraftToScheduled = (draft: SavedDraft) => {
    const ts = Math.floor(new Date(draftScheduleAt).getTime() / 1000)
    if (!draftScheduleAt || !Number.isFinite(ts) || ts <= Math.floor(Date.now() / 1000)) {
      setError('Scheduled time must be in the future')
      return
    }
    const post = addScheduledPost(draft.text, ts, pubkey)
    if (!post) {
      setError('Could not schedule this draft')
      return
    }
    removeSavedDraft(draft.id, pubkey)
    setError(null)
    setSchedulingDraftId(null)
    setDraftScheduleAt('')
    setDrafts(listSavedDrafts(pubkey))
    setScheduled(listScheduledPosts(pubkey))
    setActiveTab('scheduled')
    setToast(`Scheduled for ${new Date(ts * 1000).toLocaleString()}`)
  }

  const handleOpenInComposer = (draft: SavedDraft) => {
    useComposerUiStore.getState().setDraftText(draft.text, pubkey)
    useComposerUiStore.getState().openNewPost()
    navigate('/')
  }

  if (!pubkey) {
    return (
      <div className="p-8 text-center space-y-3">
        <p className="text-sm text-fw-muted">{t('compose.error_not_logged_in')}</p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-4 py-2 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
        >
          {t('auth.log_in')}
        </button>
      </div>
    )
  }

  return (
    <div className="min-h-screen">
      {/* Header */}
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/95 backdrop-blur-md border-b border-fw-outline-variant px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarClock className="w-4 h-4 text-fw-accent-text shrink-0" />
          <h1 className="font-bold text-base text-fw-text truncate">{t('nav.drafts')}</h1>
        </div>
        <button
          type="button"
          onClick={() => {
            useComposerUiStore.getState().openNewPost()
            navigate('/')
          }}
          className="px-3 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer shrink-0"
        >
          {t('compose.new_post')}
        </button>
      </div>

      {/* Privacy & local-execution disclosure */}
      <div className="px-4 py-2.5 bg-fw-surface-1/70 border-b border-fw-outline-variant flex items-start gap-2 text-xs text-fw-text-secondary">
        <ShieldCheck className="w-4 h-4 text-fw-success-text shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Stored strictly locally in this browser per account (zero third-party scheduler server).
          Scheduled posts publish automatically while a Fire Wisp tab is open, and are wiped on Hard Logout.
        </p>
      </div>

      {/* Square borderless tabs */}
      <div
        role="tablist"
        aria-label="Drafts and scheduled posts"
        className="flex border-b border-fw-outline-variant bg-fw-surface-0 text-xs font-semibold"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'scheduled'}
          onClick={() => setActiveTab('scheduled')}
          className={`flex-1 py-2.5 border-b-2 inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'scheduled'
              ? 'border-fw-primary text-fw-text bg-fw-surface-1/50'
              : 'border-transparent text-fw-muted hover:text-fw-text'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Scheduled</span>
          <span className="text-[10px] opacity-80 tabular-nums">({scheduled.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'drafts'}
          onClick={() => setActiveTab('drafts')}
          className={`flex-1 py-2.5 border-b-2 inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'drafts'
              ? 'border-fw-primary text-fw-text bg-fw-surface-1/50'
              : 'border-transparent text-fw-muted hover:text-fw-text'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>{t('nav.drafts')}</span>
          <span className="text-[10px] opacity-80 tabular-nums">({drafts.length})</span>
        </button>
      </div>

      {error && (
        <div className="px-4 py-2 bg-red-500/15 text-fw-error-text text-xs font-medium">
          {error}
        </div>
      )}

      {activeTab === 'scheduled' ? (
        scheduled.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-2 text-sm text-fw-muted">
            <Clock className="w-6 h-6 mx-auto opacity-60" />
            <p>No scheduled posts queued.</p>
          </div>
        ) : (
          <div className="divide-y divide-fw-outline-variant">
            {scheduled.map((p) => {
              const isEditing = editingScheduledId === p.id
              return (
                <div key={p.id} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-fw-muted">
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-fw-accent-text">
                      <Clock className="w-3.5 h-3.5" />
                      {new Date(p.scheduledFor * 1000).toLocaleString()}
                    </span>
                    {p.attempts && p.attempts > 0 ? (
                      <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                        Retry {p.attempts}
                      </span>
                    ) : null}
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        value={editScheduledText}
                        onChange={(e) => setEditScheduledText(e.target.value)}
                        rows={4}
                        className="w-full p-2.5 bg-fw-surface-1 text-sm text-fw-text focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="datetime-local"
                          value={editScheduledAt}
                          onChange={(e) => setEditScheduledAt(e.target.value)}
                          aria-label="Reschedule date and time"
                          className="px-2.5 py-1.5 bg-fw-surface-1 text-xs text-fw-text"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveScheduledEdit(p.id)}
                          className="px-3 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
                        >
                          {t('btn.save')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingScheduledId(null)}
                          className="px-3 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary text-xs font-semibold cursor-pointer"
                        >
                          {t('btn.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm text-fw-text whitespace-pre-wrap break-words">
                        {p.text}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handlePublishNow(p.id, p.text, 'scheduled')}
                          className="px-2.5 py-1 bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          <span>{t('compose.publish')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingScheduledId(p.id)
                            setEditScheduledText(p.text)
                            setEditScheduledAt(toDatetimeLocalValue(p.scheduledFor))
                            setError(null)
                          }}
                          className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>{t('btn.edit')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setScheduled(removeScheduledPost(p.id, pubkey))}
                          className="px-2.5 py-1 bg-red-500/15 hover:bg-red-500/25 text-fw-error-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{t('btn.delete')}</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )
      ) : drafts.length === 0 ? (
        <div className="py-16 px-4 text-center space-y-2 text-sm text-fw-muted">
          <FileText className="w-6 h-6 mx-auto opacity-60" />
          <p>No saved drafts yet. Use Save draft in the post composer to keep notes here.</p>
        </div>
      ) : (
        <div className="divide-y divide-fw-outline-variant">
          {drafts.map((d) => {
            const isEditing = editingDraftId === d.id
            const isScheduling = schedulingDraftId === d.id
            return (
              <div key={d.id} className="p-4 space-y-2.5">
                <div className="text-[11px] text-fw-muted tabular-nums">
                  Updated {new Date(d.updatedAt * 1000).toLocaleString()}
                </div>

                {isEditing ? (
                  <div className="space-y-2">
                    <textarea
                      value={editDraftText}
                      onChange={(e) => setEditDraftText(e.target.value)}
                      rows={4}
                      className="w-full p-2.5 bg-fw-surface-1 text-sm text-fw-text focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveDraftEdit(d.id)}
                        className="px-3 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
                      >
                        {t('btn.save')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingDraftId(null)}
                        className="px-3 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary text-xs font-semibold cursor-pointer"
                      >
                        {t('btn.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-sm text-fw-text whitespace-pre-wrap break-words">
                      {d.text}
                    </p>
                    {isScheduling && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="datetime-local"
                          value={draftScheduleAt}
                          onChange={(e) => setDraftScheduleAt(e.target.value)}
                          aria-label="Schedule draft date and time"
                          className="px-2.5 py-1.5 bg-fw-surface-1 text-xs text-fw-text"
                        />
                        <button
                          type="button"
                          onClick={() => handlePromoteDraftToScheduled(d)}
                          className="px-3 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
                        >
                          Schedule
                        </button>
                        <button
                          type="button"
                          onClick={() => setSchedulingDraftId(null)}
                          className="px-2.5 py-1.5 bg-fw-surface-2 text-fw-text-secondary text-xs font-semibold cursor-pointer"
                        >
                          {t('btn.cancel')}
                        </button>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenInComposer(d)}
                        className="px-2.5 py-1 bg-fw-primary/20 hover:bg-fw-primary text-fw-accent-text hover:text-fw-on-primary text-xs font-semibold cursor-pointer"
                      >
                        Open in Composer
                      </button>
                      <button
                        type="button"
                        disabled={busyId === d.id}
                        onClick={() => void handlePublishNow(d.id, d.text, 'draft')}
                        className="px-2.5 py-1 bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>{t('compose.publish')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSchedulingDraftId(isScheduling ? null : d.id)
                          setDraftScheduleAt('')
                          setError(null)
                        }}
                        className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Clock className="w-3 h-3" />
                        <span>Schedule</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDraftId(d.id)
                          setEditDraftText(d.text)
                          setError(null)
                        }}
                        className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>{t('btn.edit')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrafts(removeSavedDraft(d.id, pubkey))}
                        className="px-2.5 py-1 bg-red-500/15 hover:bg-red-500/25 text-fw-error-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{t('btn.delete')}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
