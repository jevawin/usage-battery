// Usage Battery: context, 5-hour and 7-day usage above the prompt.
//
//   Context (14K) [battery] 7% ∙ Session (4h 50m) [battery] 6% ∙ Week (2d 8h) [battery] 87%
//
// Each segment is [label] [battery] [percent used]; the label shortens as the
// band narrows (battery.ts). Desktop draws Lucide icons as SVG; the terminal
// has no Svg element, so it draws the battery from text.
import type { Register } from 'claude-code'

import { batterySvg, contextWindow, formatTokens, layout, levelFor, limitWindow } from './battery'
import type { Limit, Window } from './battery'

let context: number | null = null
// Tokens in context, and the token count where this session's model auto-compacts.
let tokens: number | null = null
let compactAt: number | null = null
let fiveHour: Limit | null = null
let sevenDay: Limit | null = null
let ticker: { cancel: () => void } | null = null

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try {
      // Compact point first: take() saves limits, and a failed save must not
      // leave the battery measuring against the full window.
      await readCompactPoint($)
      await take($, await $.session.usage())
    } catch {
      // No reading yet; session.measure fills it after the first turn.
    }
    // Seen: a chat just opened, or just reloaded, reads no limits until a turn
    // ends. Show the last ones any chat saw, dimmed, until a fresh reading.
    if (!fiveHour || !sevenDay) {
      const saved = (await $.store.get(SAVED)) as Saved | undefined
      fiveHour ??= saved?.fiveHour ? { ...saved.fiveHour, stale: true } : null
      sevenDay ??= saved?.sevenDay ? { ...saved.sevenDay, stale: true } : null
    }
    // Time left moves on its own, so redraw each minute.
    ticker?.cancel()
    ticker = $.clock.every(60_000, () => $.ui.invalidate('ui.render'))
    $.ui.invalidate('ui.render')
    return result
  })

  on('session.measure', async ($, e, next) => {
    await readCompactPoint($)
    await take($, e)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || context === null) {
      return next(e)
    }
    const now = await $.clock.now()
    const windows: Window[] = [contextWindow(context, tokens === null ? undefined : formatTokens(tokens))]
    if (fiveHour) windows.push(limitWindow('Session', fiveHour, now))
    if (sevenDay) windows.push(limitWindow('Week', sevenDay, now))

    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    // The terminal has no Svg. resolve() fills every name in, a missing one as
    // a fragment, so check the surface rather than the table.
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : null

    // The longest layout that fits; the row still wraps if the estimate is off.
    const segments = layout(windows, e.props.bodyColumns, Svg ? 3 : 5)

    const parts = segments.map((s, i) => {
      const level = levelFor(s.percent)
      const label = <Text dimColor>{s.label}</Text>
      const battery = Svg
        ? <Svg key={`b${i}`} source={batterySvg(level, s.stale)} alt={`${100 - s.percent}% left${s.stale ? ', last seen' : ''}`} width={18} height={18} />
        : <Text color={level.color} dimColor={s.stale}>{`[${level.text}]`}</Text>
      return (
        <Box key={`s${i}`} flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          {label}
          {battery}
          <Text tabular dimColor={s.stale}>{s.percent}%</Text>
          {i < segments.length - 1 ? <Text dimColor>∙</Text> : null}
        </Box>
      )
    })

    return (
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1} paddingX={1}>
        {parts}
      </Box>
    )
  })
}

// Limits are the account's, so one saved reading serves every chat.
const SAVED = 'limits'
type Saved = { fiveHour?: Limit; sevenDay?: Limit }

async function take($: { store: { set: (key: string, value: unknown) => Promise<void> } }, u: { context: { percent?: number; tokens?: number; window: number }; rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[] }) {
  const c = u.context
  if (c?.window) {
    // A reading without tokens drops the count rather than showing an old one.
    tokens = c.tokens ?? null
    // Against the compact point once known; the full window until then.
    const limit = compactAt ?? c.window
    context = tokens === null ? Math.round(c.percent ?? 0) : percentOf(tokens, limit)
  }
  const pick = (kind: string) => {
    const r = u.rateLimits.find(l => l.kind === kind)
    return r ? { percent: Math.round(r.percentUsed), resetsAt: r.resetsAt } : null
  }
  const five = pick('five_hour')
  const seven = pick('seven_day')
  fiveHour = five ?? fiveHour
  sevenDay = seven ?? sevenDay
  if (five || seven) {
    // A window still on its saved reading is saved back as it was.
    const plain = (l: Limit | null) => (l ? { percent: l.percent, resetsAt: l.resetsAt } : undefined)
    await $.store.set(SAVED, { fiveHour: plain(fiveHour), sevenDay: plain(sevenDay) })
  }
}

// The token count where this session's model auto-compacts (settings can set
// a smaller window per model, e.g. Opus 500K; compaction fires a little under
// it). Read on each measurement, so a model switch is picked up. The summary
// breakdown is estimated locally, so it costs no API call.
async function readCompactPoint($: { session: { usage: (a?: { breakdown?: 'summary' | 'full' }) => Promise<{ context: { breakdown?: { autoCompactThreshold?: number; rawMaxTokens: number; isAutoCompactEnabled: boolean } } }> } }) {
  try {
    const b = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
    if (!b) return
    compactAt = b.isAutoCompactEnabled && b.autoCompactThreshold ? b.autoCompactThreshold : b.rawMaxTokens
    if (tokens !== null && compactAt) context = percentOf(tokens, compactAt)
  } catch {
    // Keep the last reading.
  }
}

// Capped at 100: tokens can pass the compact point just before it fires.
const percentOf = (n: number, of: number) => Math.min(100, Math.round((n / of) * 100))
