import { describe, expect, it } from 'vitest'
import { shouldShowInstallHint } from '../../src/ui/install-hint'

const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const SAFARI_IPAD =
  'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const CHROME_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1'
const FIREFOX_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15'
const EDGE_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/123.0 Version/17.0 Mobile/15E148 Safari/605.1.15'
const WEBVIEW_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Mobile Safari/537.36'
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'

const env = (ua: string, extra: Partial<{ standalone: boolean; dismissed: boolean }> = {}) => ({
  ua,
  standalone: false,
  dismissed: false,
  ...extra,
})

describe('shouldShowInstallHint', () => {
  it('Safari de iPhone, sin instalar y sin cerrar → true', () => {
    expect(shouldShowInstallHint(env(SAFARI_IPHONE))).toBe(true)
  })
  it('Safari de iPad → true', () => {
    expect(shouldShowInstallHint(env(SAFARI_IPAD))).toBe(true)
  })
  it('ya instalada (standalone) → false', () => {
    expect(shouldShowInstallHint(env(SAFARI_IPHONE, { standalone: true }))).toBe(false)
  })
  it('ya cerrado → false', () => {
    expect(shouldShowInstallHint(env(SAFARI_IPHONE, { dismissed: true }))).toBe(false)
  })
  it.each([
    ['Chrome en iOS', CHROME_IOS],
    ['Firefox en iOS', FIREFOX_IOS],
    ['Edge en iOS', EDGE_IOS],
    ['webview sin Safari', WEBVIEW_IOS],
    ['Android', ANDROID],
    ['escritorio', DESKTOP],
  ])('%s → false', (_n, ua) => {
    expect(shouldShowInstallHint(env(ua))).toBe(false)
  })
})
