import { useState } from 'react'
import { ExternalLink, Gamepad2, Play, ShieldCheck } from 'lucide-react'
import { ARCADE_GAMES } from '../lib/arcadeCatalog'

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'community', label: 'Community' },
  { id: 'arcade', label: 'Arcade' },
  { id: 'puzzle', label: 'Puzzle' },
  { id: 'shooter', label: 'Shooters' },
  { id: 'strategy', label: 'Strategy' },
  { id: 'other', label: 'More' },
] as const

export function matchesArcadeFilter(gameCategory: string, community: boolean, filter: string): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'community':
      return community
    case 'arcade':
      return gameCategory === 'arcade' || gameCategory === 'maze'
    case 'puzzle':
      return gameCategory === 'puzzle' || gameCategory === 'logic'
    case 'shooter':
      return gameCategory === 'shooter' || gameCategory === 'artillery'
    case 'strategy':
      return gameCategory === 'strategy' || gameCategory === 'defense'
    case 'other':
      return gameCategory === 'miner' || gameCategory === 'racing' || gameCategory === 'runner'
    default:
      return true
  }
}

export function ArcadePage() {
  const [filter, setFilter] = useState<string>('all')
  const visible = ARCADE_GAMES.filter((g) => matchesArcadeFilter(g.category, g.community, filter))

  return (
    <div data-testid="arcade-page" className="px-4 pt-4 pb-6 md:px-5 md:pt-5">
      <div className="flex items-start justify-between gap-3 pb-4 border-b border-fw-outline-variant">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-lg bg-fw-primary/15 text-fw-accent-text flex items-center justify-center shrink-0">
            <Gamepad2 className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-fw-text leading-tight">Arcade</h1>
              <span className="px-1.5 py-0.5 rounded bg-fw-primary/15 text-fw-accent-text text-[10px] font-bold uppercase tracking-wide leading-none">
                Beta
              </span>
            </div>
            <p className="text-xs text-fw-muted mt-0.5">
              Small games. Sovereign fun. Play in browser or as sandboxed napplets.
            </p>
          </div>
        </div>
        <a
          href="https://arcade.firewisp.de/"
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition"
        >
          <span>Full site</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      {/* Flat underline filter tabs (zero pill capsules per UI hygiene rule) */}
      <div
        role="tablist"
        aria-label="Arcade categories"
        className="flex items-center gap-5 overflow-x-auto fw-no-scrollbar border-b border-fw-outline-variant -mx-4 px-4 md:-mx-5 md:px-5"
      >
        {FILTERS.map((f) => {
          const active = filter === f.id
          return (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`arcade-filter-${f.id}`}
              onClick={() => setFilter(f.id)}
              className={`shrink-0 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors cursor-pointer ${
                active
                  ? 'border-fw-primary text-fw-accent-text'
                  : 'border-transparent text-fw-muted hover:text-fw-text'
              }`}
            >
              {f.label}
            </button>
          )
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4">
        {visible.map((game, idx) => (
          <article
            key={game.id}
            data-testid={`arcade-card-${game.id}`}
            className="rounded-xl border border-fw-outline-variant bg-fw-surface-1 overflow-hidden flex flex-col motion-safe:transition-[transform,border-color] motion-safe:duration-200 motion-safe:hover:-translate-y-0.5 hover:border-fw-primary/40"
          >
            <a
              href={game.playUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="relative block aspect-video bg-fw-surface-2 overflow-hidden group"
            >
              <img
                src={game.imageUrl}
                alt={game.title}
                loading={idx < 4 ? 'eager' : 'lazy'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.03]"
              />
              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-semibold backdrop-blur-sm">
                {game.categoryLabel}
              </span>
            </a>
            <div className="p-3.5 flex flex-col flex-1 gap-3">
              <div className="min-w-0">
                <h2 className="font-bold text-sm text-fw-text leading-snug truncate">{game.title}</h2>
                {game.authorName && (
                  <p className="text-xs text-fw-muted mt-0.5 truncate">By {game.authorName}</p>
                )}
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-2">
                <a
                  href={game.playUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-bold transition"
                >
                  <Play className="w-3.5 h-3.5" />
                  Play
                </a>
                {game.nappletUrl && (
                  <a
                    href={game.nappletUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open as sandboxed NIP-5D napplet"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text text-xs font-semibold transition"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-fw-accent-text" />
                    Napplet
                  </a>
                )}
                {game.repoUrl && (
                  <a
                    href={game.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-fw-muted hover:text-fw-text transition"
                  >
                    Source
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>

      {visible.length === 0 && (
        <p className="py-10 text-center text-sm text-fw-muted">No games in this category yet.</p>
      )}
    </div>
  )
}
