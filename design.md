# Design: LifeOS Console (Anthropic/Claude Edition)

The locked system. Every Hallmark run and subagent reads this first and all pages share it.

## System
- Genre: modern-minimal
- Shape of the first page: app screen (Developer Console & Command Workstation)
- Theme: Console (with Anthropic/Claude brand colorway)
- Axes: dark obsidian / grotesk-sans / terracotta-amber · posture: restrained

## Tokens
`tokens.css` is the source of truth.
- Paper (ground): `#141413` (dark) / `#FAF9F5` (light parchment)
- Paper-2 (panels): `#1B1A18` (dark) / `#FFFFFF` (light)
- Paper-3 (recessed/code): `#10100F` (dark) / `#F0EEE6` (light)
- Primary Accent: `#D97757` (Claude Terracotta Orange)
- Cool Accent: `#6A9BCC` (Instrument / telemetry slate blue)
- Ok / Bad: `#788C5D` (Anthropic Sage) / `#E05D44` (Rust Red)
- Text / Ink: `#FAF9F5` (dark mode primary) / `#141413` (light mode primary)
- Muted / Rule: `#B0AEA5` (text secondary), `#2A2926` (1px hairline seam), `#3D3B37` (active border)
- Fonts:
  - Display & Body: `"Host Grotesk", "Inter", -apple-system, sans-serif` (500 weight for heads, untracked, sentence case)
  - Measured / Outlier: `"Atkinson Hyperlegible Mono", "JetBrains Mono", monospace` (slashed-zero, tabular-nums for metrics, timers, amounts, timestamps, IDs)
- Radii: Card `8px`, Pill/Button `5px`, Small `4px`.
- Shadows: None (elevation is marked by 1px hairline seams and step transitions in lightness).

## Controls
- Primary Button: Terracotta fill (`var(--color-accent)`), text `#FFFFFF`, radius `5px`, height ~34px, font-weight 500.
- Secondary / Ghost Button: Outline `1px solid var(--color-rule-2)` on `var(--color-paper-2)`, text `var(--color-ink)`.
- Chips & Badges: Small 1px rule outline, pill radius `4px`, monospace or label face, tinted soft accent/cool.
- Inputs: Recessed `var(--color-paper-3)` ground, `1px solid var(--color-rule)` border, radius `5px`.
- Focus ring: `outline: 2px solid var(--color-focus); outline-offset: 2px;` appearing instantly on `:focus-visible`.

## Programmer Console Rules (Hallmark Floor)
- 1px hairline seams for cards and panels (`border: 1px solid var(--color-rule)`).
- Never an eyebrow, never uppercase tracked small caps.
- Monospace is reserved for code, timers, monetary values, timestamps, and IDs.
- Never transition width, height, top, or left. Only transform and opacity.
- Never purple-to-blue gradients or blurry cards.
- Both `html` and `body` carry `overflow-x: clip;` (never hidden).
- All animations respect `prefers-reduced-motion: reduce`.

## Exports
- Master Tokens: `tokens.css`
- Master Base Rules: `public_html/assets/base.css`
- OS Chrome & Focus: `public_html/assets/os.css`
- Dashboard Overview: `public_html/assets/dashboard.css`
- Landing Site: `site/assets/site.css`
