import { getDoc, doc } from 'firebase/firestore'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptChallenge, sendChallenge } from '../../src/core/challenges'
import { createFirestoreChannel } from '../../src/net/firestore-channel'
import { createMatchSession } from '../../src/core/session'
import type { FirebaseHandles } from '../../src/core/firebase'
import type { MatchResult, InputSource } from '../../src/core/contracts'
import type { MatchDoc, UserDoc } from '../../src/core/types'
import { ensureUserDoc } from '../../src/core/users'
import { get, ref } from 'firebase/database'
import {
  cleanupEmulators, resetEmulators, seedAllowlist, signInTestUser, teardownApps, until,
} from './helpers/emulator-users'

let appSeq = 0
type P = { fb: FirebaseHandles; uid: string }
async function player(email: string, name: string): Promise<P> {
  const fb = await signInTestUser(`ch-${appSeq++}`, email)
  const uid = fb.auth.currentUser!.uid
  await ensureUserDoc({ uid, displayName: name, photoURL: null }, fb)
  return { fb, uid }
}

let alice: P, bob: P, mid: string
type Got = { data: unknown; from: 'me' | 'opponent' }
const collect = (ch: ReturnType<typeof createFirestoreChannel>) => {
  const got: Got[] = []
  ch.onMessage((data, from) => got.push({ data, from }))
  return got
}

beforeEach(async () => {
  await resetEmulators()
  await seedAllowlist(['alice@test.com', 'bob@test.com'])
  alice = await player('alice@test.com', 'Alice')
  bob = await player('bob@test.com', 'Bob')
  const cid = await sendChallenge(bob.uid, 'chess', { time: '5+3' }, alice.fb)
  mid = await acceptChallenge(cid, bob.fb)
})
afterEach(teardownApps)
afterAll(cleanupEmulators)

describe('canal por Firestore', () => {
  it('entrega en orden con from me/opponent y history() reconstruye', async () => {
    const a = createFirestoreChannel(mid, alice.uid, alice.fb)
    const b = createFirestoreChannel(mid, bob.uid, bob.fb)
    const ga = collect(a), gb = collect(b)
    a.send({ n: 1 }); a.send({ n: 2 }); a.send({ n: 3 })
    await until(() => gb.length, (n) => n === 3)
    await until(() => ga.length, (n) => n === 3)
    expect(gb).toEqual([1, 2, 3].map((n) => ({ data: { n }, from: 'opponent' })))
    expect(ga).toEqual([1, 2, 3].map((n) => ({ data: { n }, from: 'me' })))
    const c = createFirestoreChannel(mid, bob.uid, bob.fb)
    expect(await c.history()).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
    ;[a, b, c].forEach((x) => x.close())
  })

  it('close() deja de entregar', async () => {
    const a = createFirestoreChannel(mid, alice.uid, alice.fb)
    const b = createFirestoreChannel(mid, bob.uid, bob.fb)
    const gb = collect(b)
    a.send('x')
    await until(() => gb.length, (n) => n === 1)
    b.close()
    a.send('y')
    await until(async () => (await a.history()).length, (n) => n === 2)
    await new Promise((r) => setTimeout(r, 300))
    expect(gb.length).toBe(1)
    a.close()
  })

  it('envíos concurrentes de ambos: todos una vez y mismo orden total', async () => {
    const a = createFirestoreChannel(mid, alice.uid, alice.fb)
    const b = createFirestoreChannel(mid, bob.uid, bob.fb)
    const ga = collect(a), gb = collect(b)
    const N = 6
    await Promise.all([
      ...Array.from({ length: N }, (_, i) => a.send(`a${i}`)),
      ...Array.from({ length: N }, (_, i) => b.send(`b${i}`)),
    ])
    await until(() => [ga.length, gb.length], ([x, y]) => x === 2 * N && y === 2 * N, 15000)
    expect(ga.map((g) => g.data)).toEqual(gb.map((g) => g.data))
    expect(new Set(ga.map((g) => g.data)).size).toBe(2 * N)
    for (const p of ['a', 'b']) {
      expect(ga.filter((g) => String(g.data).startsWith(p)).map((g) => g.data)).toEqual(
        Array.from({ length: N }, (_, i) => `${p}${i}`),
      )
    }
    expect(await a.history()).toEqual(ga.map((g) => g.data))
    a.close(); b.close()
  })
})

describe('canal: registro y oyentes', () => {
  it('un onMessage tardío recibe lo anterior en orden, una vez, y lo posterior una vez', async () => {
    const a = createFirestoreChannel(mid, alice.uid, alice.fb)
    const b = createFirestoreChannel(mid, bob.uid, bob.fb)
    const first = collect(b)
    a.send(1); a.send(2); a.send(3)
    await until(() => first.length, (n) => n === 3)
    const late = collect(b)
    expect(late.map((g) => g.data)).toEqual([1, 2, 3])
    a.send(4)
    await until(() => late.length, (n) => n >= 4)
    await new Promise((r) => setTimeout(r, 200))
    expect(late.map((g) => g.data)).toEqual([1, 2, 3, 4])
    expect(await b.history()).toEqual([1, 2, 3, 4])
    a.close(); b.close()
  })

  it('un oyente que lanza no corta la entrega', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = createFirestoreChannel(mid, alice.uid, alice.fb)
    const b = createFirestoreChannel(mid, bob.uid, bob.fb)
    b.onMessage(() => { throw new Error('boom') })
    const gb = collect(b)
    a.send(1); a.send(2)
    await until(() => gb.length, (n) => n === 2)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    a.close(); b.close()
  })

  it('send tras close no hace nada', async () => {
    const a = createFirestoreChannel(mid, alice.uid, alice.fb)
    const b = createFirestoreChannel(mid, bob.uid, bob.fb)
    a.close()
    a.send('x')
    await new Promise((r) => setTimeout(r, 300))
    expect(await b.history()).toEqual([])
    b.close()
  })
})

describe('MatchSession', () => {
  const input: InputSource = { get: () => 0, destroy() {} }
  const userOf = async (p: P) => (await getDoc(doc(p.fb.db, 'users', p.uid))).data() as UserDoc
  const matchOf = async () => (await getDoc(doc(alice.fb.db, 'matches', mid))).data() as MatchDoc

  it('construye PlayerInfo/isHost y finish es idempotente', async () => {
    const [ua, ub, m] = [await userOf(alice), await userOf(bob), await matchOf()]
    const done: MatchResult[] = []
    const s = createMatchSession(mid, ua, ub, m, 'turns', input, (r) => done.push(r), alice.fb)
    expect(s.isHost).toBe(true)
    expect(s.me).toMatchObject({ uid: alice.uid, name: 'Alice', elo: 1200 })
    expect(s.opponent.uid).toBe(bob.uid)
    expect(s.options).toEqual({ time: '5+3' })
    s.finish({ winner: 'me', reason: 'resign' })
    s.finish({ winner: 'opponent' })
    await until(() => done.length, (n) => n >= 1)
    expect(done).toEqual([{ winner: 'me', reason: 'resign' }])
    expect((await matchOf()).reports[alice.uid]).toEqual({ winner: alice.uid, reason: 'resign' })
    const st = await get(ref(alice.fb.rtdb, `status/${alice.uid}`))
    expect(st.val()?.state).not.toBe('playing')
    s.net.close()
  })

  it('los reportes coherentes de ambos aplican el ELO una vez', async () => {
    const [ua, ub, m] = [await userOf(alice), await userOf(bob), await matchOf()]
    const da: MatchResult[] = [], db: MatchResult[] = []
    const sa = createMatchSession(mid, ua, ub, m, 'turns', input, (r) => da.push(r), alice.fb)
    const sb = createMatchSession(mid, ub, ua, m, 'turns', input, (r) => db.push(r), bob.fb)
    expect(sb.isHost).toBe(false)
    sa.finish({ winner: 'me' })
    sb.finish({ winner: 'opponent' })
    await until(() => [da.length, db.length], ([x, y]) => x === 1 && y === 1)
    const fin = await until(matchOf, (x) => x.status === 'applied')
    expect(fin.reports[alice.uid].winner).toBe(alice.uid)
    expect(fin.reports[bob.uid].winner).toBe(alice.uid)
    expect((await userOf(alice)).ratings.chess!.elo).toBeGreaterThan(1200)
    expect((await userOf(alice)).ratings.chess!.games).toBe(1)
    sa.net.close(); sb.net.close()
  })

  it('un fallo al reportar se registra y no impide onFinished', async () => {
    const [ua, ub, m] = [await userOf(alice), await userOf(bob), await matchOf()]
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const done: MatchResult[] = []
    const s = createMatchSession('no-existe', ua, ub, m, 'turns', input, (r) => done.push(r), alice.fb)
    s.finish({ winner: 'draw' })
    await until(() => done.length, (n) => n === 1)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    s.net.close()
  })
})
