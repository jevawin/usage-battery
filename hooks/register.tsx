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
// The contextMeasure setting: 'full-window' (default) or 'auto-compact'.
let toCompact = false
// Whether the band offers the contextMeasure choice: once, until answered.
let offerOpen = false

export const register: Register = (on, options) => {
  toCompact = options.contextMeasure === 'auto-compact'
  compactAt = null
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // A refused command must not stop the band from drawing.
    try {
      await $.command.register({
        name: 'usage-battery',
        description: 'Show or switch what the Context battery measures against',
        argumentHint: '[full-window|auto-compact]',
      })
    } catch {}
    try {
      offerOpen = !(await $.store.get(OFFERED))
    } catch {
      offerOpen = false
    }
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

  // /usage-battery shows the setting; /usage-battery auto-compact switches it.
  on('command.run', { command: 'usage-battery' }, async ($, e) => {
    const asked = MEASURES.find(m => m.value === (e.args ?? '').trim().toLowerCase())
    if (!asked) {
      const now = toCompact ? MEASURES[1] : MEASURES[0]
      return { text: `Context measures against ${now.name}. Switch with /usage-battery ${now === MEASURES[0] ? MEASURES[1].value : MEASURES[0].value}.` }
    }
    await closeOffer($)
    const deny = await setMeasure($, asked.value)
    return { text: deny ? `Couldn't switch: ${deny}` : `Context now measures against ${asked.name}.` }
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

    const row = (
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1} paddingX={1}>
        {parts}
      </Box>
    )
    if (!offerOpen) return row

    // Once, until a button is pressed or /usage-battery is run.
    const { Button } = elements
    const choose = async (value: Measure) => {
      await closeOffer($)
      if ((value === 'auto-compact') !== toCompact) await setMeasure($, value)
    }
    return (
      <Box flexDirection="column">
        {row}
        <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1} paddingX={1}>
          <Text dimColor>Context can measure against the full window or the auto-compact point. Change it later with /usage-battery.</Text>
          <Button key="full-window" label={`Full window${toCompact ? '' : ' (current)'}`} onPress={() => choose('full-window')} />
          <Button key="auto-compact" label={`Auto-compact${toCompact ? ' (current)' : ''}`} onPress={() => choose('auto-compact')} />
        </Box>
      </Box>
    )
  })
}

type Measure = 'full-window' | 'auto-compact'
const MEASURES: { value: Measure; name: string }[] = [
  { value: 'full-window', name: "the model's full window" },
  { value: 'auto-compact', name: 'the auto-compact point' },
]

// Set once the offer is answered, so no later chat shows it.
const OFFERED = 'contextMeasureOffered'

async function closeOffer($: { store: { set: (key: string, value: unknown) => Promise<void> }; ui: { invalidate: (event: 'ui.render') => void } }) {
  offerOpen = false
  $.ui.invalidate('ui.render')
  await $.store.set(OFFERED, true)
}

// Changes this plugin's own userConfig field as /config would; the engine then
// reloads the module with the new options. Returns a reason when refused.
async function setMeasure($: { config: { list: () => Promise<{ key: string }[]>; set: (a: { key: string; value: string }) => Promise<{ deny?: string }> } }, value: Measure): Promise<string | undefined> {
  try {
    const rows = await $.config.list()
    const key = rows.find(r => r.key === 'usage-battery.contextMeasure')?.key ?? rows.find(r => r.key.endsWith('.contextMeasure'))?.key
    if (!key) return 'the setting was not found'
    return (await $.config.set({ key, value })).deny
  } catch (err) {
    return err instanceof Error ? err.message : 'unknown error'
  }
}

// Limits are the account's, so one saved reading serves every chat.
const SAVED = 'limits'
type Saved = { fiveHour?: Limit; sevenDay?: Limit }

async function take($: { store: { set: (key: string, value: unknown) => Promise<void> } }, u: { context: { percent?: number; tokens?: number; window: number }; rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[] }) {
  const c = u.context
  if (c?.window) {
    // A reading without tokens drops the count rather than showing an old one.
    tokens = c.tokens ?? null
    // Against the compact point when set and known; else the full window.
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
// it). Read on each measurement, so a model switch is picked up. Only read
// when contextMeasure is 'auto-compact'. Unverified: that the summary
// breakdown is estimated locally and costs no API call.
async function readCompactPoint($: { session: { usage: (a?: { breakdown?: 'summary' | 'full' }) => Promise<{ context: { breakdown?: { autoCompactThreshold?: number; rawMaxTokens: number; isAutoCompactEnabled: boolean } } }> } }) {
  if (!toCompact) return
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
