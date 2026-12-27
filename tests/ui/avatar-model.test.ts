import { describe, expect, it } from 'vitest'
import { AVATAR_OPTIONS, isValidAvatar, randomAvatar } from '../../src/shared/avatar/model'

const ok = {
  skin: 2,
  hair: 3,
  hairColor: AVATAR_OPTIONS.hairColors[0],
  shirt: AVATAR_OPTIONS.shirts[0],
  shorts: AVATAR_OPTIONS.shorts[0],
  number: 10,
  shoes: 1,
}

describe('AVATAR_OPTIONS', () => {
  it('tiene las cantidades del diseño', () => {
    expect(AVATAR_OPTIONS.skins).toHaveLength(6)
    expect(AVATAR_OPTIONS.hairStyles).toHaveLength(14)
    expect(AVATAR_OPTIONS.hairColors).toHaveLength(8)
    expect(AVATAR_OPTIONS.shirts).toHaveLength(12)
    expect(AVATAR_OPTIONS.shorts).toHaveLength(12)
    expect(AVATAR_OPTIONS.shoes).toHaveLength(4)
  })

  it('los colores son hex de 6 dígitos en minúsculas y sin repetir', () => {
    for (const list of [AVATAR_OPTIONS.skins, AVATAR_OPTIONS.hairColors, AVATAR_OPTIONS.shirts, AVATAR_OPTIONS.shorts]) {
      for (const c of list) expect(c).toMatch(/^#[0-9a-f]{6}$/)
      expect(new Set(list).size).toBe(list.length)
    }
  })
})

describe('isValidAvatar', () => {
  it('acepta un avatar correcto', () => {
    expect(isValidAvatar(ok)).toBe(true)
    expect(isValidAvatar({ ...ok, number: 0 })).toBe(true)
    expect(isValidAvatar({ ...ok, number: 99, skin: 5, hair: 13, shoes: 3 })).toBe(true)
  })

  it('rechaza number fuera de 0–99 o no entero', () => {
    expect(isValidAvatar({ ...ok, number: 100 })).toBe(false)
    expect(isValidAvatar({ ...ok, number: -1 })).toBe(false)
    expect(isValidAvatar({ ...ok, number: 7.5 })).toBe(false)
    expect(isValidAvatar({ ...ok, number: '7' })).toBe(false)
  })

  it('rechaza índices fuera de rango', () => {
    expect(isValidAvatar({ ...ok, skin: 6 })).toBe(false)
    expect(isValidAvatar({ ...ok, hair: -1 })).toBe(false)
    expect(isValidAvatar({ ...ok, hair: 14 })).toBe(false)
    expect(isValidAvatar({ ...ok, shoes: 4 })).toBe(false)
    expect(isValidAvatar({ ...ok, skin: 1.5 })).toBe(false)
  })

  it('rechaza colores fuera de AVATAR_OPTIONS', () => {
    expect(isValidAvatar({ ...ok, shirt: '#123456' })).toBe(false)
    expect(isValidAvatar({ ...ok, shorts: 'red' })).toBe(false)
    const notHair = AVATAR_OPTIONS.shirts.find((c) => !(AVATAR_OPTIONS.hairColors as readonly string[]).includes(c))!
    expect(isValidAvatar({ ...ok, hairColor: notHair })).toBe(false)
    expect(isValidAvatar({ ...ok, shirt: ok.shirt.toUpperCase() })).toBe(false)
  })

  it('rechaza campos que faltan o sobran y valores que no son objeto', () => {
    const { shoes: _s, ...missing } = ok
    expect(isValidAvatar(missing)).toBe(false)
    expect(isValidAvatar({ ...ok, extra: 1 })).toBe(false)
    expect(isValidAvatar(null)).toBe(false)
    expect(isValidAvatar('avatar')).toBe(false)
    expect(isValidAvatar([])).toBe(false)
  })
})

describe('randomAvatar', () => {
  it('siempre produce avatares válidos', () => {
    for (let i = 0; i < 200; i++) expect(isValidAvatar(randomAvatar())).toBe(true)
    expect(isValidAvatar(randomAvatar(() => 0))).toBe(true)
    expect(isValidAvatar(randomAvatar(() => 0.999999))).toBe(true)
  })
})
