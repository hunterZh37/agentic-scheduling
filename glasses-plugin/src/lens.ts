// Pure text layout for the G2 lens (576 x 288, one left-aligned font, no styling).
// Everything here is plain functions of data, so it is unit-testable without
// the glasses. Kept to ASCII glyphs: the firmware font set is not documented
// for symbols like check marks, and a missing glyph renders as nothing.

export interface TodayRow {
  key: string
  kind: 'event' | 'block' | 'booking' | 'todo' | 'birthday'
  tag: string
  title: string
  time: string | null
  done: boolean
  carriedOver: boolean
  recurring: boolean
}

export interface Today {
  date: string
  now: string
  timezone: string
  view: 'sections' | 'timeline'
  rows: TodayRow[]
  nowIndex: number
  warnings: string[]
  /// Read-only key for the Dashboard widget (see public/widget/manifest.json).
  widgetKey?: string
}

/// Lines per lens page. A line is ~27 px on the 288 px lens: header, a gap and
/// 8 rows fill it (measured in the simulator, 2026-12-10).
export const LINES_PER_PAGE = 8
const TITLE_MAX = 30

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}~` : s)

/// "11:00 – 11:30 AM" -> "11:00-11:30a": the lens is narrow.
export function shortTime(t: string | null): string {
  if (!t) return ''
  if (t === 'All day') return 'all day'
  return t
    .replace(/\s*[–-]\s*/g, '-')
    .replace(/\s*AM/g, 'a')
    .replace(/\s*PM/g, 'p')
}

/// One row: "[x] Meeting with Lukas  11:00-11:30a". Tags that carry meaning on
/// the lens (sub-task progress, carried over) follow the title.
export function rowLine(r: TodayRow): string {
  const box = r.done ? '[x]' : '[ ]'
  const extras = [/^\d+ of \d+$/.test(r.tag) ? r.tag.replace(' of ', '/') : '', r.carriedOver ? '<' : '']
    .filter(Boolean)
    .join(' ')
  const time = shortTime(r.time)
  return [box, clip(r.title, TITLE_MAX), extras, time].filter(Boolean).join('  ')
}

/// All lines of the Today view, with the now-line placed where the dashboard
/// draws it. Returns the lines and the index of the now-line (or -1).
export function todayLines(t: Today): { lines: string[]; nowLine: number } {
  const lines: string[] = []
  let nowLine = -1
  t.rows.forEach((r, i) => {
    if (i === t.nowIndex) {
      nowLine = lines.length
      lines.push(`---- now ${t.now} ----`)
    }
    lines.push(rowLine(r))
  })
  if (t.nowIndex >= t.rows.length && t.nowIndex >= 0) {
    nowLine = lines.length
    lines.push(`---- now ${t.now} ----`)
  }
  if (t.rows.length === 0) lines.push('Nothing on today.')
  if (t.warnings.length) lines.push(`(${t.warnings.length} calendar not loaded)`)
  return { lines, nowLine }
}

/// Split lines into lens pages.
export function paginate(lines: string[], per = LINES_PER_PAGE): string[][] {
  const pages: string[][] = []
  for (let i = 0; i < lines.length; i += per) pages.push(lines.slice(i, i + per))
  return pages.length ? pages : [[]]
}

/// The page that holds the now-line, so the lens opens at the current time.
export function pageOfLine(line: number, per = LINES_PER_PAGE): number {
  return line < 0 ? 0 : Math.floor(line / per)
}

/// Header + one page of the Today view, ready for a text container.
export function todayScreen(t: Today, page: number): { text: string; page: number; pages: number } {
  const { lines } = todayLines(t)
  const pages = paginate(lines)
  const p = Math.max(0, Math.min(page, pages.length - 1))
  const more = pages.length > 1 ? `  ${p + 1}/${pages.length}` : ''
  const header = `TODAY  ${t.date}  ${t.now}${more}`
  return { text: [header, '', ...pages[p]].join('\n'), page: p, pages: pages.length }
}

/// Wrap prose to a width so Alex's reply can be paged by lines.
export function wrap(text: string, width = 44): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && (line + ' ' + word).length > width) {
        out.push(line)
        line = word
      } else {
        line = line ? `${line} ${word}` : word
      }
    }
    out.push(line)
  }
  return out
}

/// Alex's screen: what it heard, then the reply, paged.
export function alexScreen(heard: string, reply: string, page: number): { text: string; page: number; pages: number } {
  const lines = [...wrap(`> ${heard}`), '', ...wrap(reply)]
  const pages = paginate(lines, LINES_PER_PAGE + 1)
  const p = Math.max(0, Math.min(page, pages.length - 1))
  const footer = pages.length > 1 ? `\n(${p + 1}/${pages.length}, swipe for more)` : ''
  return { text: pages[p].join('\n') + footer, page: p, pages: pages.length }
}
