import { describe, it, expect } from 'vitest'
import { rowLine, shortTime, todayLines, todayScreen, pageOfLine, alexScreen, wrap, type Today } from './lens'

const row = (title: string, extra: Partial<Today['rows'][0]> = {}) => ({
  key: title, kind: 'event' as const, tag: 'Event', title, time: null, done: false, carriedOver: false, recurring: false, ...extra,
})

const today: Today = {
  date: 'Thu Dec 10', now: '2:26 PM', timezone: 'America/Los_Angeles', view: 'timeline', warnings: [],
  rows: [
    row('Write HRI SDC reviews (4)', { kind: 'todo', tag: '0 of 5', carriedOver: true }),
    row('Work on O1-A hackathon', { kind: 'todo', tag: 'Actionable', carriedOver: true }),
    row('Meeting with Lukas', { time: '11:00 – 11:30 AM', done: true }),
    row('Lunch/Dinner', { kind: 'block', tag: 'Reserved', time: '2:30 – 3:20 PM' }),
  ],
  nowIndex: 3,
}

describe('lens layout', () => {
  it('shortens times for the narrow lens', () => {
    expect(shortTime('11:00 – 11:30 AM')).toBe('11:00-11:30a')
    expect(shortTime('11:30 AM – 12:15 PM')).toBe('11:30a-12:15p')
    expect(shortTime('All day')).toBe('all day')
  })

  it('writes one row per item with done, progress and carried-over marks', () => {
    expect(rowLine(today.rows[0])).toBe('[ ]  Write HRI SDC reviews (4)  0/5 <')
    expect(rowLine(today.rows[2])).toBe('[x]  Meeting with Lukas  11:00-11:30a')
  })

  it('places the now-line where the dashboard draws it', () => {
    const { lines, nowLine } = todayLines(today)
    expect(lines[nowLine]).toBe('---- now 2:26 PM ----')
    expect(lines[nowLine + 1]).toContain('Lunch/Dinner')
  })

  it('pages long days and opens on the page with the now-line', () => {
    const long: Today = { ...today, rows: Array.from({ length: 20 }, (_, i) => row(`Item ${i}`)), nowIndex: 15 }
    const { nowLine } = todayLines(long)
    const p = pageOfLine(nowLine)
    const s = todayScreen(long, p)
    expect(s.pages).toBe(3)
    expect(s.text).toContain('---- now 2:26 PM ----')
    expect(s.text.split('\n')[0]).toBe('TODAY  Thu Dec 10  2:26 PM  2/3')
  })

  it('wraps and pages Alex replies', () => {
    expect(wrap('one two three', 7)).toEqual(['one two', 'three'])
    const s = alexScreen('cancel the gym', 'Delete "Gym", Fri Dec 11, 4-5:30pm? Confirm?', 0)
    expect(s.text.startsWith('> cancel the gym\n\nDelete "Gym"')).toBe(true)
  })
})
