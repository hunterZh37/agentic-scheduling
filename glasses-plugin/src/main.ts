// Alex on the G2: the dashboard's Today list always on the lens, and Alex by voice.
//
// Lens gestures (temple touchpad or R1 ring):
//   Today  : tap = talk to Alex, swipe = page, double tap = exit dialog
//   Listen : tap = send, double tap = cancel
//   Alex   : tap = reply by voice, swipe = page, double tap = back to Today
//   Menu (tap then long press): Yes, No, Refresh, New chat
//
// One full-screen text container, updated in place with textContainerUpgrade
// (flicker-free). Every bridge call goes through one queue with a timeout, as
// the SDK docs require: concurrent calls can drop the BLE link.
import {
  waitForEvenAppBridge,
  AudioInputSource,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { todayScreen, alexScreen, pageOfLine, todayLines, type Today } from './lens'
import { ask, getToday, pcmToBase64, ApiError, type ChatTurn } from './api'
import { mountPhoneUi, loadToken, type AskResult } from './phone'

type Mode = 'today' | 'listening' | 'thinking' | 'alex' | 'setup'

const MAIN = { containerID: 1, containerName: 'main' }
/// While the Even app is open. 60 s made a new event take up to 3 minutes to
/// show (REGRESSIONS #77); the server caches 15 s, so this is near real time.
const POLL_MS = 15_000
const MAX_RECORD_MS = 30_000
const CHAT_IDLE_MS = 10 * 60_000
const MENU = { yes: 1, no: 2, refresh: 3, newChat: 4 }

// --- state --------------------------------------------------------------------
let mode: Mode = 'today'
let page = 0
let today: Today | null = null
let history: ChatTurn[] = []
let lastChatAt = 0
let alex = { heard: '', reply: '' }

// SDK 0.0.16 exports no setBackgroundState/onBackgroundRestore (the docs
// describe them for a later SDK), so after the Even app's background migration
// the plugin starts fresh and simply reloads Today. A chat in progress is lost.

let token = ''
/// True from the moment a phone Send is accepted until its answer lands. Set
/// before the first await, so two quick Sends cannot both reach the server.
let phoneBusy = false
let audio: Uint8Array[] = []
let recordTimer: ReturnType<typeof setTimeout> | undefined

// --- bridge queue -------------------------------------------------------------
let bridge: EvenAppBridge
let chain: Promise<unknown> = Promise.resolve()
function q<T>(fn: () => Promise<T>, timeoutMs = 5000): Promise<T | undefined> {
  const run = chain.then(() =>
    Promise.race([fn(), new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs))]),
  )
  chain = run.catch(() => undefined)
  return run.catch(() => undefined)
}

let shown = ''
async function show(text: string) {
  const content = text.slice(0, 1900) || ' '
  if (content === shown) return
  shown = content
  await q(() => bridge.textContainerUpgrade(new TextContainerUpgrade({ ...MAIN, content, contentOffset: 0, contentLength: 0 })))
}

// --- screens ------------------------------------------------------------------
async function render() {
  if (mode === 'setup') return show('Alex needs your token.\n\nOpen Alex in the Even app on your phone\nand paste your glasses token.')
  if (mode === 'listening') return show('Listening...\n\nSpeak, then tap to send.\nDouble tap to cancel.')
  if (mode === 'thinking') return show(alex.heard ? `> ${alex.heard}\n\nAlex is thinking...` : 'Alex is thinking...')
  if (mode === 'alex') {
    const s = alexScreen(alex.heard, alex.reply, page)
    page = s.page
    return show(s.text)
  }
  if (!today) return show('TODAY\n\nLoading...')
  const s = todayScreen(today, page)
  page = s.page
  return show(s.text)
}

async function refreshToday(jumpToNow = false, fresh = false) {
  if (!token) return
  try {
    today = await getToday(token, fresh)
    void storeWidgetKey(today.widgetKey)
    if (jumpToNow) page = pageOfLine(todayLines(today).nowLine)
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      mode = 'setup'
    } else if (!today) {
      await show('TODAY\n\nCould not reach your calendar.\nTap and hold, then Refresh.')
      return
    }
  }
  if (mode === 'today' || mode === 'setup') await render()
}

/// The Dashboard widget reads its key from this SDK storage key (its manifest
/// binds config.k to it). Written only when it changes.
const WIDGET_KEY = 'alex.widgetKey'
let storedWidgetKey = ''
async function storeWidgetKey(k: string | undefined) {
  if (!k || k === storedWidgetKey) return
  const ok = await q(() => bridge.setLocalStorage(WIDGET_KEY, k))
  if (ok) storedWidgetKey = k
  else console.warn('[alex] could not store the widget key')
}

// --- talking to Alex ----------------------------------------------------------
async function startListening() {
  if (Date.now() - lastChatAt > CHAT_IDLE_MS) history = []
  audio = []
  mode = 'listening'
  await render()
  await q(() => bridge.audioControl(true, AudioInputSource.Glasses))
  recordTimer = setTimeout(() => void stopListening(true), MAX_RECORD_MS)
}

async function stopListening(send: boolean) {
  clearTimeout(recordTimer)
  await q(() => bridge.audioControl(false))
  if (!send) {
    mode = history.length ? 'alex' : 'today'
    page = 0
    return render()
  }
  const chunks = audio
  audio = []
  await send_({ audio: pcmToBase64(chunks) })
}

/// Plain words for the lens and the phone when Alex cannot answer.
function failureText(code: string): string {
  if (code === 'rate_limited') return 'Too many requests this hour. Try later.'
  if (code === 'text_too_long') return 'That was too long for Alex (2,000 characters max). Try a shorter message.'
  if (code === 'unauthorized') return 'Your glasses token was not accepted. Paste a new one on your phone.'
  if (code === 'network') return 'Could not reach Alex. Check your connection and try again.'
  return `Alex could not answer (${code}).`
}

async function send_(input: { audio: string } | { text: string }): Promise<{ ok: true; reply: string } | { ok: false; message: string }> {
  // Set synchronously, before any await, so a second Send (phone) or tap
  // (glasses) arriving now sees 'thinking' and is refused.
  mode = 'thinking'
  alex = { heard: 'text' in input ? input.text : '', reply: '' }
  await render()
  let result: { ok: true; reply: string } | { ok: false; message: string }
  try {
    const r = await ask(token, input, history)
    alex = { heard: r.heard, reply: r.reply }
    if (r.heard) history = [...history, { role: 'user' as const, content: r.heard }, { role: 'assistant' as const, content: r.reply }].slice(-12)
    lastChatAt = Date.now()
    result = { ok: true, reply: r.reply }
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'network'
    const message = failureText(code)
    alex = { heard: alex.heard, reply: message }
    result = { ok: false, message }
    if (code === 'unauthorized') {
      mode = 'setup'
      await render()
      return result
    }
  }
  mode = 'alex'
  page = 0
  await render()
  // Alex may have changed the calendar: refresh the list in the background.
  void refreshToday(false, true)
  return result
}

// --- input ----------------------------------------------------------------------
async function onTap() {
  if (phoneBusy) return // a phone Send is on its way; don't race it with speech
  if (mode === 'today' || mode === 'alex') return startListening()
  if (mode === 'listening') return stopListening(true)
}

async function onDoubleTap() {
  if (mode === 'listening') return stopListening(false)
  if (mode === 'alex') {
    mode = 'today'
    page = today ? pageOfLine(todayLines(today).nowLine) : 0
    return render()
  }
  if (mode === 'today' || mode === 'setup') return q(() => bridge.shutDownPageContainer(1))
}

async function onScroll(dir: 1 | -1) {
  if (mode !== 'today' && mode !== 'alex') return
  page = Math.max(0, page + dir)
  await render()
}

async function onMenu(id: number) {
  if (id === MENU.refresh) return refreshToday(true, true)
  if (id === MENU.newChat) {
    history = []
    mode = 'today'
    return render()
  }
  if ((id === MENU.yes || id === MENU.no) && history.length && mode !== 'thinking') {
    return send_({ text: id === MENU.yes ? 'yes' : 'no' })
  }
}

// --- boot -----------------------------------------------------------------------
const PAGE = {
  containerTotalNum: 1,
  textObject: [
    new TextContainerProperty({
      ...MAIN,
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 288,
      borderWidth: 0,
      borderColor: 0,
      paddingLength: 8,
      content: 'Alex',
      isEventCapture: 1,
    }),
  ],
  menuObject: new MenuContainerProperty({
    menuItems: [
      new MenuItemProperty({ itemName: 'Yes', itemID: MENU.yes }),
      new MenuItemProperty({ itemName: 'No', itemID: MENU.no }),
      new MenuItemProperty({ itemName: 'Refresh', itemID: MENU.refresh }),
      new MenuItemProperty({ itemName: 'New chat', itemID: MENU.newChat }),
    ],
  }),
}

async function main() {
  bridge = await waitForEvenAppBridge()
  token = await loadToken(bridge)
  // Simulator only: `?devToken=` with a throwaway local token. import.meta.env.DEV
  // is false in `vite build`, so this branch is not in the packed plugin.
  if (import.meta.env.DEV && !token) token = new URLSearchParams(location.search).get('devToken') ?? ''
  mountPhoneUi(
    bridge,
    token,
    async (t) => {
      token = t
      mode = 'today'
      await refreshToday(true, true)
    },
    async (text): Promise<AskResult> => {
      if (!token) return { status: 'no_token' }
      if (mode === 'thinking' || phoneBusy) return { status: 'busy' }
      phoneBusy = true
      try {
        if (mode === 'listening') await stopListening(false)
        if (Date.now() - lastChatAt > CHAT_IDLE_MS) history = []
        const r = await send_({ text })
        return r.ok ? { status: 'sent', reply: r.reply } : { status: 'error', message: r.message }
      } finally {
        phoneBusy = false
      }
    },
  )
  if (!token) mode = 'setup'

  const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(PAGE))
  // A reload inside the Even app (or the dev server's hot reload) finds the
  // page already created and gets 1; rebuild the same layout instead.
  if (result !== 0) {
    console.warn('[alex] startup page returned', result, '- rebuilding')
    await q(() => bridge.rebuildPageContainer(new RebuildPageContainer(PAGE)))
  }

  bridge.onEvenHubEvent((event) => {
    if (event.menuItemClickEvent) return void onMenu(event.menuItemClickEvent.itemID ?? 0)
    if (event.audioEvent) {
      if (mode === 'listening') audio.push(event.audioEvent.audioPcm)
      return
    }
    if (event.textEvent) {
      const t = event.textEvent.eventType ?? 0
      if (t === OsEventTypeList.SCROLL_TOP_EVENT) return void onScroll(-1)
      if (t === OsEventTypeList.SCROLL_BOTTOM_EVENT) return void onScroll(1)
      return
    }
    if (event.sysEvent) {
      const t = event.sysEvent.eventType ?? 0
      if (t === OsEventTypeList.CLICK_EVENT) return void onTap()
      if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) return void onDoubleTap()
      if (t === OsEventTypeList.FOREGROUND_ENTER_EVENT) return void refreshToday(mode === 'today', true)
      if (t === OsEventTypeList.FOREGROUND_EXIT_EVENT && mode === 'listening') return void stopListening(false)
      if (t === OsEventTypeList.ABNORMAL_EXIT_EVENT || t === OsEventTypeList.SYSTEM_EXIT_EVENT) {
        void q(() => bridge.audioControl(false))
      }
    }
  })

  await render()
  await refreshToday(true)
  setInterval(() => void refreshToday(), POLL_MS)
}

void main()
