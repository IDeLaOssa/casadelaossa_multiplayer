import { describe, expect, it } from 'vitest'
import { AIM_IDLE_MS, AIM_MOVE_PX, createMouseAim } from '../../../src/games/futsal/mouse-aim'

type P = { x: number; y: number }
const player: P = { x: 100, y: 100 }
/** La «cámara»: el mundo es la pantalla desplazada `cam` unidades. */
let cam = 0
const toWorld = (p: P) => ({ x: p.x + cam, y: p.y })
const setup = () => {
  cam = 0
  const m = createMouseAim()
  const move = (x: number, y: number, now: number) => m.move({ x, y }, { x, y }, now)
  const press = (x: number, y: number, now: number, charges = true) => m.press({ x, y }, { x, y }, now, charges)
  const aim = (now: number, charging = false, at: P = player) => m.aim(now, charging, at, toWorld)
  return { m, move, press, aim }
}

describe('apuntado con el ratón: solo si se mueve de verdad', () => {
  it('el primer evento solo fija la referencia', () => {
    const { move, aim } = setup()
    expect([AIM_MOVE_PX, AIM_IDLE_MS]).toEqual([6, 1500])
    move(300, 100, 0)
    expect(aim(0)).toBeNull()
  })

  it('un ratón quieto (pointermove repetidos en el mismo sitio) no apunta', () => {
    const { move, aim } = setup()
    for (let t = 0; t < 5000; t += 100) move(300, 100, t)
    expect(aim(5000)).toBeNull()
  })

  it('hacen falta 6 px acumulados', () => {
    const { move, aim } = setup()
    move(300, 100, 0)
    move(303, 100, 10)
    move(303, 102, 20)
    expect(aim(20)).toBeNull()
    move(304, 102, 30)
    expect(aim(30)).toEqual({ x: 304, y: 102 })
    move(305, 102, 40)
    expect(aim(40)).toEqual({ x: 305, y: 102 })
  })

  it('caduca a los 1500 ms sin movimiento y vuelve a pedir 6 px', () => {
    const { move, aim } = setup()
    move(300, 100, 0)
    move(310, 100, 0)
    move(310, 100, 1000) // sintético: no renueva
    expect(aim(1500)).not.toBeNull()
    expect(aim(1501)).toBeNull()
    move(312, 100, 2000)
    expect(aim(2000)).toBeNull()
    move(316, 100, 2010)
    expect(aim(2010)).toEqual({ x: 316, y: 100 })
  })

  it('un clic apunta en el acto, y con el botón cargando vale siempre', () => {
    const { press, aim, m } = setup()
    press(300, 100, 0)
    expect(aim(0, true)).toEqual({ x: 300, y: 100 })
    expect(aim(10_000, true)).toEqual({ x: 300, y: 100 })
    m.release(10_000)
    // Al soltar, el chute aún lo ve; luego caduca como siempre.
    expect(aim(10_016, false)).toEqual({ x: 300, y: 100 })
    expect(aim(10_000 + AIM_IDLE_MS + 1)).toBeNull()
  })

  it('el botón derecho apunta pero no lo mantiene vivo', () => {
    const { press, aim } = setup()
    press(300, 100, 0, false)
    expect(aim(0)).not.toBeNull()
    expect(aim(2000)).toBeNull()
  })

  it('si caduca cargando con el teclado conserva la dirección con la que empezó, sin saltos', () => {
    const { move, aim } = setup()
    move(280, 100, 0)
    move(300, 160, 0)
    expect(aim(1000, true)).toEqual({ x: 300, y: 160 }) // dirección (200, 60)
    cam = 50 // la cámara se mueve con el ratón quieto
    const me = { x: 120, y: 90 }
    expect(aim(1600, true, me)).toEqual({ x: 320, y: 150 })
    // Al soltar, la lectura del chute (y la siguiente) siguen viendo esa dirección.
    expect(aim(1616, false, me)).toEqual({ x: 320, y: 150 })
    expect(aim(1700, false, me)).toEqual({ x: 320, y: 150 })
    expect(aim(2000, false, me)).toBeNull()
  })

  it('si el ratón se mueve durante la carga, se conserva la última dirección que dio', () => {
    const { move, aim } = setup()
    move(280, 100, 0)
    move(300, 160, 0)
    aim(100, true)
    move(300, 40, 500)
    aim(500, true)
    expect(aim(2500, true)).toEqual({ x: 300, y: 40 })
  })

  it('sin apuntado al empezar la carga no se inventa uno', () => {
    const { aim } = setup()
    expect(aim(0, true)).toBeNull()
    expect(aim(3000, false)).toBeNull()
  })

  it('al salir del campo se olvida todo', () => {
    const { m, press, aim } = setup()
    press(300, 100, 0)
    aim(0, true)
    m.leave()
    expect(aim(10, true)).toBeNull()
  })
})

describe('carga de teclado con el ratón caducando', () => {
  it('si la cámara se movió antes de caducar, al caducar el apuntado no salta', () => {
    const { move, aim } = setup()
    move(300, 100, 0)
    move(310, 100, 0)
    expect(aim(100, true)).toEqual({ x: 310, y: 100 })
    cam = 80 // la cámara se mueve con el ratón quieto
    expect(aim(1400, true)).toEqual({ x: 390, y: 100 })
    cam = 160
    expect(aim(1500, true)).toEqual({ x: 470, y: 100 })
    expect(aim(1501, true)).toEqual({ x: 470, y: 100 })
    cam = 300 // ya caducado: la dirección se queda como estaba
    expect(aim(1600, true)).toEqual({ x: 470, y: 100 })
  })
})
