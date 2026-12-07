# Usage Battery

A Claude Code mod that shows your usage in one line above the prompt: how full the chat's context is, and how much of your 5-hour and weekly limits you've used, each as a coloured battery with the time left until it resets.

![Usage Battery in the desktop app, dark theme](images/band-dark.png)

![Usage Battery in the desktop app, light theme](images/band-light.png)

## What it shows

Each part reads `[name] [battery] [% used]`:

- **Context**: how full this chat's context window is.
- **Session (4h 54m)**: your 5-hour limit, and the time until it resets.
- **Week (6d 15h)**: your weekly limit, and the time until it resets.

The battery drains as you use more:

| Used | Battery | Colour |
|---|---|---|
| under 25% | full | green |
| 25–49% | two bars | green |
| 50–74% | one bar | yellow |
| 75–89% | empty | amber |
| 90% and up | warning | red |

Each colour has at least 3:1 contrast on light and dark backgrounds.

## It fits the space it has

The labels shorten as the window narrows:

![The four layouts, wide to narrow](images/layouts.png)

## In the terminal

The terminal can't draw icons, so the battery is drawn with text:

![Usage Battery in the terminal](images/terminal.png)

## Install

From a terminal:

```bash
claude plugin install usage-battery --marketplace jevawin/usage-battery
```

Or at the Claude Code prompt:

```
/plugin install usage-battery --marketplace jevawin/usage-battery
```

It shows in new chats, in the desktop app and the terminal.

## Settings

**Context measured against** (`contextMeasure`) sets what the Context battery is a share of:

- `full-window` (default): the model's whole context window, e.g. 1M tokens.
- `auto-compact`: the point where the chat auto-compacts, your own limit if you've set one. 100% means compaction is about to fire.

The first time the mod loads, a row under the band offers the choice. Press **Full window** or **Auto-compact** and it doesn't show again.

To change it later, run `/usage-battery` to see the current setting, or `/usage-battery auto-compact` (or `full-window`) to switch. Or run `/plugin configure usage-battery@usage-battery`, or this from a terminal:

```bash
echo '{"contextMeasure":"auto-compact"}' | claude plugin configure usage-battery@usage-battery --values-stdin
```

The desktop app's plugin settings don't list it. The token count in brackets shows either way.

## Notes

- **Session and Week need a Claude subscription.** On an API key there are no limits to show, so only Context appears.
- **Limits can lag in a new chat.** Claude Code only learns them from a reply, so a chat that's new, idle or just reloaded shows the last limits any chat saw, dimmed, until its next reply. Those can be slightly behind if you've used Claude elsewhere since.
- **Context is a share of the whole window by default.** Claude Code's own "context left" notice counts towards the auto-compact point, which is lower, so the two can differ. Set **Context measured against** to `auto-compact` to match it (see Settings).
- **One band per chat.** Another mod that draws above the prompt competes for the same spot.
- The images are drawn by `scripts/readme-images.ts` from the mod's own layout code. They aren't screenshots of the app.

## Develop

```bash
claude plugin test .
```

`hooks/battery.ts` holds what the band shows: levels, colours, labels and layouts. `hooks/register.tsx` reads your usage and draws it. Run `node scripts/readme-images.ts` to redraw the images (needs Google Chrome).

Battery icons are from [Lucide](https://lucide.dev) (ISC licence).

## Licence

MIT
