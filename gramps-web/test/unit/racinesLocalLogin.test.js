import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'
import {
  getRacinesSecret,
  isRacinesLocal,
  racinesLocalLogin,
  racinesEnsureLoggedIn,
  resetRacinesLoginAttempts,
  MAX_AUTO_LOGINS,
  AUTO_LOGIN_WINDOW_MS,
} from '../../src/RacinesLocalLogin.js'

function okResponse(body) {
  return {status: 200, json: async () => body}
}

describe('Racines local login', () => {
  beforeEach(() => {
    localStorage.clear()
    resetRacinesLoginAttempts()
    window.__RACINES__ = {secret: 'le-secret'}
  })

  afterEach(() => {
    delete window.__RACINES__
    vi.unstubAllGlobals()
  })

  it('detects local mode from the injected secret', () => {
    expect(isRacinesLocal()).toBe(true)
    expect(getRacinesSecret()).toBe('le-secret')
    window.__RACINES__ = {secret: 42}
    expect(isRacinesLocal()).toBe(false)
    delete window.__RACINES__
    expect(isRacinesLocal()).toBe(false)
  })

  it('posts the secret and stores both tokens', async () => {
    const fetchMock = vi.fn(async () =>
      okResponse({access_token: 'acc', refresh_token: 'ref'})
    )
    vi.stubGlobal('fetch', fetchMock)
    const result = await racinesLocalLogin()
    expect(result).toEqual({})
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/racines\/local-login$/)
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({secret: 'le-secret'})
    expect(localStorage.getItem('access_token')).toBe('acc')
    expect(localStorage.getItem('refresh_token')).toBe('ref')
    expect(
      Number(localStorage.getItem('access_token_expires'))
    ).toBeGreaterThan(Date.now())
  })

  it('does not call the server without a secret', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    delete window.__RACINES__
    const result = await racinesLocalLogin()
    expect(result.error).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a refused login without storing tokens', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({status: 403, json: async () => ({})}))
    )
    const result = await racinesLocalLogin()
    expect(result.error).toBe('Error 403')
    expect(localStorage.getItem('access_token')).toBeNull()
  })

  it('reports incomplete responses and network errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse({access_token: 'acc'}))
    )
    expect((await racinesLocalLogin()).error).toBeTruthy()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Network error')
      })
    )
    expect((await racinesLocalLogin()).error).toBe('Network error')
  })

  it('shares one request between simultaneous callers', async () => {
    const fetchMock = vi.fn(async () =>
      okResponse({access_token: 'a', refresh_token: 'r'})
    )
    vi.stubGlobal('fetch', fetchMock)
    const [a, b] = await Promise.all([
      racinesEnsureLoggedIn(),
      racinesEnsureLoggedIn(),
    ])
    expect(a).toEqual({})
    expect(b).toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops retrying after too many automatic logins', async () => {
    const fetchMock = vi.fn(async () =>
      okResponse({access_token: 'a', refresh_token: 'r'})
    )
    vi.stubGlobal('fetch', fetchMock)
    const t0 = 1_000_000
    const results = await Array.from({length: MAX_AUTO_LOGINS}).reduce(
      async (previous, _, i) => [
        ...(await previous),
        await racinesEnsureLoggedIn(t0 + i),
      ],
      Promise.resolve([])
    )
    expect(results).toEqual(Array(MAX_AUTO_LOGINS).fill({}))
    const blocked = await racinesEnsureLoggedIn(t0 + MAX_AUTO_LOGINS)
    expect(blocked.error).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(MAX_AUTO_LOGINS)
    // a later window allows logins again
    expect(await racinesEnsureLoggedIn(t0 + AUTO_LOGIN_WINDOW_MS + 10)).toEqual(
      {}
    )
  })
})
