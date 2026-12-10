// The phone side of the plugin: the Even app shows this page in its WebView.
// It takes typed or dictated questions for Alex (any phone keyboard, Wispr
// Flow included: no server-side speech-to-text needed), and takes the glasses
// token once and keeps it in the Even app's
// local storage (the SDK store; browser localStorage does not survive restarts
// there). The token is never in the plugin's code or its URL.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { API_BASE } from './api'

export const TOKEN_KEY = 'alex.glassesToken'

export function mountPhoneUi(
  bridge: EvenAppBridge,
  token: string,
  onSaved: (token: string) => void,
  onAsk: (text: string) => Promise<void>,
) {
  const root = document.getElementById('app')!
  const draw = (saved: boolean, note = '') => {
    root.innerHTML = `
      <h1>Alex</h1>
      <p class="dim">Your Today list and Alex, on your glasses.</p>
      <section class="card">
        <label for="ask">Ask Alex</label>
        <textarea id="ask" rows="3" placeholder="Type or dictate (Wispr Flow works here). The reply shows on your glasses."></textarea>
        <button id="send">Send to Alex</button>
      </section>
      <section class="card">
        <label for="tok">Glasses token</label>
        <input id="tok" type="password" autocomplete="off" placeholder="${saved ? 'Saved. Paste a new one to replace it.' : 'Paste your token'}" />
        <button id="save">Save</button>
        <p class="dim" id="note">${note}</p>
      </section>
      <section class="card dim">
        <p><b>On the glasses</b></p>
        <p>Tap: talk to Alex. Tap again to send.</p>
        <p>Swipe: scroll. Double tap: back, or exit.</p>
        <p>Tap then hold: Yes, No, Refresh, New chat.</p>
      </section>
      <p class="dim small">Server: ${API_BASE}</p>`
    root.querySelector<HTMLButtonElement>('#send')!.onclick = async () => {
      const box = root.querySelector<HTMLTextAreaElement>('#ask')!
      const text = box.value.trim()
      if (!text) return
      box.value = ''
      await onAsk(text)
    }
    root.querySelector<HTMLButtonElement>('#save')!.onclick = async () => {
      const input = root.querySelector<HTMLInputElement>('#tok')!
      const value = input.value.trim()
      if (!value) return
      const ok = await bridge.setLocalStorage(TOKEN_KEY, value)
      input.value = ''
      if (ok) {
        onSaved(value)
        draw(true, 'Saved on this phone.')
      } else {
        draw(saved, 'Could not save. Try again.')
      }
    }
  }
  draw(!!token)
}
