// The phone side of the plugin: the Even app shows this page in its WebView.
// It takes typed or dictated questions for Alex (any phone keyboard, Wispr
// Flow included: no server-side speech-to-text needed), and takes the glasses
// token once and keeps it in the Even app's local storage (the SDK store;
// browser localStorage does not survive restarts there). The token is never in
// the plugin's code or its URL.
//
// The markup is static and every dynamic value goes in through textContent,
// so nothing (the ?api= override, a note, Alex's reply) can inject HTML.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { API_BASE } from './api'

export const TOKEN_KEY = 'alex.glassesToken'
/// Same cap as the server (MAX_TEXT in src/lib/agent/glassesAsk.ts).
export const MAX_ASK_CHARS = 2000

export type AskResult =
  | { status: 'sent'; reply: string }
  | { status: 'no_token' | 'busy' }
  | { status: 'error'; message: string }

const ASK_NOTE: Record<Exclude<AskResult['status'], 'sent' | 'error'>, string> = {
  no_token: 'Save your glasses token first.',
  busy: 'Alex is still answering. Try again in a moment.',
}

export function mountPhoneUi(
  bridge: EvenAppBridge,
  token: string,
  onSaved: (token: string) => void,
  onAsk: (text: string) => Promise<AskResult>,
) {
  const root = document.getElementById('app')!
  root.innerHTML = `
    <h1>Alex</h1>
    <p class="dim">Your Today list and Alex, on your glasses.</p>
    <section class="card">
      <label for="ask">Ask Alex</label>
      <textarea id="ask" rows="3" maxlength="${MAX_ASK_CHARS}" placeholder="Type or dictate (Wispr Flow works here). The reply shows on your glasses."></textarea>
      <button id="send">Send to Alex</button>
      <p class="dim" id="askNote" aria-live="polite"></p>
    </section>
    <section class="card">
      <label for="tok">Glasses token</label>
      <input id="tok" type="password" autocomplete="off" />
      <button id="save">Save</button>
      <p class="dim" id="tokNote" aria-live="polite"></p>
    </section>
    <section class="card dim">
      <p><b>On the glasses</b></p>
      <p>Tap: talk to Alex. Tap again to send.</p>
      <p>Swipe: scroll. Double tap: back, or exit.</p>
      <p>Tap then hold: Yes, No, Refresh, New chat.</p>
    </section>
    <p class="dim small" id="server"></p>`

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!
  const box = $<HTMLTextAreaElement>('#ask')
  const send = $<HTMLButtonElement>('#send')
  const askNote = $('#askNote')
  const tok = $<HTMLInputElement>('#tok')
  const tokNote = $('#tokNote')
  $('#server').textContent = `Server: ${API_BASE}`
  const setSaved = (saved: boolean) => {
    tok.placeholder = saved ? 'Saved. Paste a new one to replace it.' : 'Paste your token'
  }
  setSaved(!!token)

  send.onclick = async () => {
    const text = box.value.trim()
    if (!text || send.disabled) return
    send.disabled = true
    send.textContent = 'Sending...'
    askNote.textContent = ''
    try {
      const r = await onAsk(text)
      // Keep the text unless it was answered, so a failed dictation is never lost.
      if (r.status === 'sent') {
        box.value = ''
        askNote.textContent = r.reply ? `Alex: ${r.reply}` : 'Sent. The reply is on your glasses.'
      } else {
        askNote.textContent = r.status === 'error' ? r.message : ASK_NOTE[r.status]
      }
    } finally {
      send.disabled = false
      send.textContent = 'Send to Alex'
    }
  }

  $<HTMLButtonElement>('#save').onclick = async () => {
    const value = tok.value.trim()
    if (!value) return
    const ok = await saveToken(bridge, value)
    tok.value = ''
    setSaved(true)
    // Use it now either way; ok says whether it will survive an app restart.
    onSaved(value)
    tokNote.textContent = ok
      ? 'Saved on this phone.'
      : 'Using it now. The Even app would not store it, so you may need to paste it again after a restart.'
  }
}

/// Store the token in the Even app's SDK storage (the reliable one). When the
/// host refuses (seen on a QR-loaded dev build, 2026-12-10), fall back to the
/// WebView's localStorage, which may not survive a restart but often does.
async function saveToken(bridge: EvenAppBridge, value: string): Promise<boolean> {
  let ok = false
  try {
    ok = (await Promise.race([bridge.setLocalStorage(TOKEN_KEY, value), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))])) === true
  } catch {
    ok = false
  }
  try {
    localStorage.setItem(TOKEN_KEY, value)
    if (!ok) ok = localStorage.getItem(TOKEN_KEY) === value
  } catch {
    // Storage blocked: the token still works for this session.
  }
  return ok
}

/// Read the token: SDK storage first, then the WebView fallback.
export async function loadToken(bridge: EvenAppBridge): Promise<string> {
  let t = ''
  try {
    // A host without the bridge never answers; give up after 3 s so the
    // WebView fallback below still gets its turn.
    t = (await Promise.race([bridge.getLocalStorage(TOKEN_KEY), new Promise<string>((r) => setTimeout(() => r(''), 3000))])) ?? ''
  } catch {
    t = ''
  }
  if (!t) {
    try {
      t = localStorage.getItem(TOKEN_KEY) ?? ''
    } catch {
      t = ''
    }
  }
  return t
}
