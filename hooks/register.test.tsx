import { expect, test } from 'claude-code/testing'

const NOW = Date.parse('2026-10-27T12:00:00Z')

const USAGE = {
  startedAt: NOW,
  context: { tokens: 14000, window: 200000, percent: 7 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 6.4, resetsAt: '2026-10-27T16:50:00Z' },
    { kind: 'seven_day', percentUsed: 87, resetsAt: '2026-10-29T20:00:00Z' },
  ],
}

const BAND = {
  plugin: 'usage-battery',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

test('the band shows all three windows on both surfaces', async ($, on) => {
  on('session.usage', () => ({ value: USAGE }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^7%$/ }))?.text).toBe('7%')
    expect((await ui.find({ type: 'Text', text: /^Session/ }))?.text).toBe('Session (4h 50m)')
    expect((await ui.find({ type: 'Text', text: /^6%$/ }))?.text).toBe('6%')
    expect((await ui.find({ type: 'Text', text: /^Week/ }))?.text).toBe('Week (2d 8h)')
    expect((await ui.find({ type: 'Text', text: /^87%$/ }))?.text).toBe('87%')
    if (surface === 'terminal') {
      expect((await ui.find({ type: 'Text', text: /▮▮▮/ }))?.text).toBe('[▮▮▮]')
      expect((await ui.find({ type: 'Text', text: /▯▯▯/ }))?.text).toBe('[▯▯▯]')
    }
    await ui.unmount()
  }
})

test('a window past its reset reads empty', async ($, on) => {
  on('session.usage', () => ({
    value: { ...USAGE, rateLimits: [{ kind: 'five_hour', percentUsed: 6, resetsAt: '2026-10-27T11:00:00Z' }] },
  }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Session/ }))?.text).toBe('Session (reset)')
  expect((await ui.find({ type: 'Text', text: /^0%$/ }))?.text).toBe('0%')
  await ui.unmount()
})

test('the band picks the longest layout that fits', async ($, on) => {
  on('session.usage', () => ({ value: USAGE }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  // Terminal widths, worked out by hand: wide needs 77 cells, medium 70, small 55
  // (" (14K)" after Context adds 6 to each).
  const cases = [
    { columns: 77, first: 'Context (14K)', limit: 'Session (4h 50m)' },
    { columns: 76, first: 'Context (14K)', limit: 'Session (4h)' },
    { columns: 70, first: 'Context (14K)', limit: 'Session (4h)' },
    { columns: 69, first: 'C (14K)', limit: 'S (4h)' },
    { columns: 55, first: 'C (14K)', limit: 'S (4h)' },
    { columns: 54, first: 'C', limit: '4h' },
    { columns: 20, first: 'C', limit: '4h' },
  ]
  for (const c of cases) {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, bodyColumns: c.columns } })
    expect((await ui.find({ type: 'Text', text: new RegExp(`^${c.first.replace(/[()]/g, '\\$&')}$`) }))?.text).toBe(c.first)
    expect((await ui.find({ type: 'Text', text: new RegExp(`^${c.limit.replace(/[()]/g, '\\$&')}$`) }))?.text).toBe(c.limit)
    await ui.unmount()
  }
})

test('saved limits show dimmed until a fresh reading, which is saved', async ($, on) => {
  const saved: unknown[] = []
  on('session.usage', () => ({ value: { ...USAGE, rateLimits: [] } }))
  on('store.get', () => ({
    value: {
      fiveHour: { percent: 6, resetsAt: '2026-10-27T16:50:00Z' },
      sevenDay: { percent: 87, resetsAt: '2026-10-29T20:00:00Z' },
    },
  }))
  on('store.set', (_, e) => (saved.push(e.value), { value: undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const before = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await before.find({ type: 'Text', text: /^Session/ }))?.text).toBe('Session (4h 50m)')
  expect((await before.find({ type: 'Text', text: /^6%$/ }))?.props.dimColor).toBe(true)
  expect((await before.find({ type: 'Text', text: /^7%$/ }))?.props.dimColor).toBeFalsy()
  await before.unmount()

  await $.session.measure({ ...USAGE, changed: ['rateLimits'] })

  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await after.find({ type: 'Text', text: /^6%$/ }))?.props.dimColor).toBeFalsy()
  expect(saved.at(-1)).toEqual({
    fiveHour: { percent: 6, resetsAt: '2026-10-27T16:50:00Z' },
    sevenDay: { percent: 87, resetsAt: '2026-10-29T20:00:00Z' },
  })
  await after.unmount()
})

test('set to auto-compact, the battery measures against the compact point', { options: { contextMeasure: 'auto-compact' } }, async ($, on) => {
  on('session.usage', () => ({
    value: { ...USAGE, context: { tokens: 112000, window: 1000000, percent: 11, breakdown: { autoCompactThreshold: 460000, rawMaxTokens: 500000, isAutoCompactEnabled: true } } },
  }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Text' })).map(x => x.text)).toEqual(['Context (112K)', '24%', '∙', 'Session (4h 50m)', '6%', '∙', 'Week (2d 8h)', '87%'])
  await ui.unmount()
})

test('context past the compact point reads 100%, not more', { options: { contextMeasure: 'auto-compact' } }, async ($, on) => {
  on('session.usage', () => ({
    value: { ...USAGE, context: { tokens: 470000, window: 1000000, percent: 47, breakdown: { autoCompactThreshold: 460000, rawMaxTokens: 500000, isAutoCompactEnabled: true } } },
  }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Text' })).map(x => x.text).slice(0, 2)).toEqual(['Context (470K)', '100%'])
  await ui.unmount()
})

test('by default, context measures against the full window', async ($, on) => {
  on('session.usage', () => ({
    value: { ...USAGE, context: { tokens: 112000, window: 1000000, percent: 11, breakdown: { autoCompactThreshold: 460000, rawMaxTokens: 500000, isAutoCompactEnabled: true } } },
  }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Text' })).map(x => x.text).slice(0, 2)).toEqual(['Context (112K)', '11%'])
  await ui.unmount()
})

// The offer and /usage-battery: a store in memory, and config rows the test answers.
function offerSetup(on: Parameters<Parameters<typeof test>[1]>[1], offered: boolean) {
  const store = new Map<string, unknown>(offered ? [['contextMeasureOffered', true]] : [])
  const sets: { key: string; value: unknown }[] = []
  on('session.usage', () => ({ value: USAGE }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'usage-battery' } }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => (store.set(e.key, e.value), { value: undefined }))
  on('config.list', () => ({ value: [{ key: 'usage-battery.contextMeasure' }] }))
  on('config.set', (_, e) => (sets.push({ key: e.key, value: e.value }), { value: e.value }))
  return { store, sets }
}

test('the band offers the context choice once, and a press sets it', async ($, on) => {
  const { store, sets } = offerSetup(on, false)
  for (const surface of ['terminal', 'desktop'] as const) {
    store.clear()
    sets.length = 0
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^Context can measure against/ }))?.text).toContain('/usage-battery')
    expect((await ui.find({ key: 'full-window' }))?.props.label).toBe('Full window (current)')
    await ui.press({ key: 'auto-compact' })
    expect(sets).toEqual([{ key: 'usage-battery.contextMeasure', value: 'auto-compact' }])
    expect(store.get('contextMeasureOffered')).toBe(true)
    await ui.unmount()
    const again = await $.ui.mount({ ...BAND, surface })
    expect(await again.find({ type: 'Text', text: /^Context can measure against/ })).toBeUndefined()
    await again.unmount()
  }
})

test('keeping the current choice closes the offer without changing the setting', async ($, on) => {
  const { store, sets } = offerSetup(on, false)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'full-window' })
  expect(sets).toEqual([])
  expect(store.get('contextMeasureOffered')).toBe(true)
  await ui.unmount()
})

test('no offer once answered', async ($, on) => {
  offerSetup(on, true)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Context can measure against/ })).toBeUndefined()
  await ui.unmount()
})

test('/usage-battery shows the setting, and switches it with an argument', async ($, on) => {
  const { sets } = offerSetup(on, true)
  on('command.run', () => ({ text: 'not ours' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await $.command.run({ command: 'usage-battery' })).text).toBe("Context measures against the model's full window. Switch with /usage-battery auto-compact.")
  expect((await $.command.run({ command: 'usage-battery', args: 'auto-compact' })).text).toBe('Context now measures against the auto-compact point.')
  expect(sets).toEqual([{ key: 'usage-battery.contextMeasure', value: 'auto-compact' }])
})
