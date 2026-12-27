import type { Avatar } from '../../core/types'
import { drawAvatar } from '../../shared/avatar/draw'
import { AVATAR_OPTIONS, isValidAvatar, randomAvatar } from '../../shared/avatar/model'
import { avatarCanvas, prepareCanvas } from '../avatar-canvas'
import { h, type Cleanup } from '../dom'

export type AvatarEditorParams = {
  /** Guarda el avatar. Si rechaza, el editor muestra el error y deja reintentar. */
  onConfirm: (avatar: Avatar) => Promise<void>
  initial?: Avatar
}

const SKIN_NAMES = ['Muy clara', 'Clara', 'Media', 'Morena', 'Oscura', 'Muy oscura']
const COLOR_NAMES: Record<string, string> = {
  '#1f1a17': 'Negro', '#4b2e1e': 'Castaño oscuro', '#8c5a2b': 'Castaño', '#e0b04a': 'Rubio',
  '#efe1b0': 'Platino', '#c2461f': 'Pelirrojo', '#9aa1aa': 'Gris', '#e86fa8': 'Rosa',
  '#e63946': 'Rojo', '#f28c28': 'Naranja', '#f4c430': 'Amarillo', '#3fae5a': 'Verde',
  '#1f8a70': 'Verde botella', '#2bb5c9': 'Turquesa', '#2f6fdb': 'Azul', '#1d3557': 'Azul marino',
  '#7b4fd6': 'Morado', '#d6418f': 'Fucsia', '#f4f1e8': 'Blanco', '#2a2d34': 'Negro', '#8a8f98': 'Gris',
}

const PREVIEW = 224

let groupSeq = 0

/** Sección del formulario: un grupo de radios con su leyenda. */
function radioGroup(legend: string, cls: string): { fieldset: HTMLFieldSetElement; list: HTMLDivElement; name: string } {
  const name = `av-${++groupSeq}`
  const list = h('div', { class: `choice-list ${cls}` })
  const fieldset = h('fieldset', { class: 'field' }, h('legend', {}, legend), list)
  return { fieldset, list, name }
}

function radio(name: string, value: string, checked: boolean, label: string, face: HTMLElement): HTMLLabelElement {
  const input = h('input', { type: 'radio', name, value, class: 'sr-only', 'aria-label': label })
  input.checked = checked
  return h('label', { class: 'choice', title: label }, input, face)
}

export function render(container: HTMLElement, params: AvatarEditorParams): Cleanup {
  let avatar: Avatar = params.initial && isValidAvatar(params.initial) ? { ...params.initial } : randomAvatar()
  let busy = false

  const preview = h('canvas', { class: 'avatar-preview', role: 'img' })
  const thumbs: Array<{ canvas: HTMLCanvasElement; draw: () => void }> = []
  /** Cada grupo de radios y el valor que debe tener marcado según el avatar. */
  const groups: Array<{ name: string; value: () => string }> = []

  const paint = (): void => {
    const ctx = prepareCanvas(preview, PREVIEW, PREVIEW)
    if (ctx) drawAvatar(ctx, avatar, 0, 0, PREVIEW)
    preview.setAttribute(
      'aria-label',
      `Vista previa: ${AVATAR_OPTIONS.hairStyles[avatar.hair].toLowerCase()}, camiseta ${(COLOR_NAMES[avatar.shirt] ?? '').toLowerCase()} con el ${avatar.number}`,
    )
    for (const t of thumbs) t.draw()
  }

  // ---- controles ----
  const form = h('form', { class: 'avatar-form', novalidate: true })

  const swatchGroup = (legend: string, key: 'hairColor' | 'shirt' | 'shorts', colors: readonly string[]): HTMLFieldSetElement => {
    const g = radioGroup(legend, 'swatches')
    groups.push({ name: g.name, value: () => avatar[key] })
    for (const c of colors) {
      const face = h('span', { class: 'swatch', style: `--c:${c}` })
      const label = radio(g.name, c, avatar[key] === c, COLOR_NAMES[c] ?? c, face)
      label.querySelector('input')!.addEventListener('change', () => {
        avatar = { ...avatar, [key]: c }
        paint()
      })
      g.list.append(label)
    }
    return g.fieldset
  }

  // Piel
  const skinGroup = radioGroup('Piel', 'swatches')
  groups.push({ name: skinGroup.name, value: () => String(avatar.skin) })
  AVATAR_OPTIONS.skins.forEach((c, i) => {
    const label = radio(skinGroup.name, String(i), avatar.skin === i, `Piel ${SKIN_NAMES[i].toLowerCase()}`, h('span', { class: 'swatch', style: `--c:${c}` }))
    label.querySelector('input')!.addEventListener('change', () => {
      avatar = { ...avatar, skin: i as Avatar['skin'] }
      paint()
    })
    skinGroup.list.append(label)
  })

  // Peinado: miniatura de la cabeza con el pelo elegido
  const hairGroup = radioGroup('Peinado', 'tiles')
  groups.push({ name: hairGroup.name, value: () => String(avatar.hair) })
  AVATAR_OPTIONS.hairStyles.forEach((styleName, i) => {
    const canvas = h('canvas', { 'aria-hidden': 'true' })
    const draw = (): void => {
      const ctx = prepareCanvas(canvas, 56, 46)
      if (ctx) drawAvatar(ctx, { ...avatar, hair: i as Avatar['hair'] }, -22, 1, 100, {})
    }
    thumbs.push({ canvas, draw })
    const label = radio(hairGroup.name, String(i), avatar.hair === i, styleName, h('span', { class: 'tile' }, canvas, h('span', { class: 'tile-name' }, styleName)))
    label.querySelector('input')!.addEventListener('change', () => {
      avatar = { ...avatar, hair: i as Avatar['hair'] }
      paint()
    })
    hairGroup.list.append(label)
  })

  // Zapatillas: miniatura de los pies
  const shoeGroup = radioGroup('Zapatillas', 'tiles')
  groups.push({ name: shoeGroup.name, value: () => String(avatar.shoes) })
  AVATAR_OPTIONS.shoes.forEach((shoeName, i) => {
    const canvas = h('canvas', { 'aria-hidden': 'true' })
    const draw = (): void => {
      // zoom a los pies: unidades 82–98 del dibujo
      const ctx = prepareCanvas(canvas, 64, 26)
      if (ctx) drawAvatar(ctx, { ...avatar, shoes: i as Avatar['shoes'] }, -48, -131, 160, {})
    }
    thumbs.push({ canvas, draw })
    const label = radio(shoeGroup.name, String(i), avatar.shoes === i, shoeName, h('span', { class: 'tile' }, canvas, h('span', { class: 'tile-name' }, shoeName)))
    label.querySelector('input')!.addEventListener('change', () => {
      avatar = { ...avatar, shoes: i as Avatar['shoes'] }
      paint()
    })
    shoeGroup.list.append(label)
  })

  // Dorsal
  const numberInput = h('input', {
    type: 'number', min: 0, max: 99, step: 1, inputmode: 'numeric', id: 'av-number', class: 'number-input',
  })
  numberInput.value = String(avatar.number)
  const setNumber = (n: number): void => {
    const v = Math.max(0, Math.min(99, Math.trunc(n)))
    avatar = { ...avatar, number: v }
    numberInput.value = String(v)
    paint()
  }
  numberInput.addEventListener('input', () => {
    const n = Number(numberInput.value)
    if (numberInput.value !== '' && Number.isFinite(n)) {
      avatar = { ...avatar, number: Math.max(0, Math.min(99, Math.trunc(n))) }
      paint()
    }
  })
  numberInput.addEventListener('change', () => setNumber(Number(numberInput.value) || 0))
  const step = (d: number, text: string, label: string): HTMLButtonElement =>
    h('button', { type: 'button', class: 'btn btn-step', 'aria-label': label, onclick: () => setNumber((avatar.number + d + 100) % 100) }, text)
  const numberField = h(
    'div',
    { class: 'field' },
    h('label', { class: 'legend', for: 'av-number' }, 'Dorsal (0–99)'),
    h('div', { class: 'stepper' }, step(-1, '−', 'Restar uno'), numberInput, step(1, '+', 'Sumar uno')),
  )

  form.append(
    skinGroup.fieldset,
    hairGroup.fieldset,
    swatchGroup('Color de pelo', 'hairColor', AVATAR_OPTIONS.hairColors),
    swatchGroup('Camiseta', 'shirt', AVATAR_OPTIONS.shirts),
    swatchGroup('Pantalón', 'shorts', AVATAR_OPTIONS.shorts),
    numberField,
    shoeGroup.fieldset,
  )
  form.addEventListener('submit', (e) => e.preventDefault())

  // Marca en los radios el estado actual (tras "Aleatorio").
  const syncControls = (): void => {
    for (const g of groups) {
      const want = g.value()
      for (const input of form.querySelectorAll<HTMLInputElement>(`input[name="${g.name}"]`)) input.checked = input.value === want
    }
    numberInput.value = String(avatar.number)
  }

  const randomBtn = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Aleatorio')
  randomBtn.addEventListener('click', () => {
    avatar = randomAvatar()
    syncControls()
    paint()
  })

  // ---- confirmación ----
  const status = h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' })
  const confirmBtn = h('button', { type: 'button', class: 'btn-amber' }, 'Crear mi avatar')

  const dialogPreview = h('div', { class: 'dialog-preview' })
  const cancelBtn = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Seguir editando')
  const acceptBtn = h('button', { type: 'button', class: 'btn-amber' }, 'Sí, es mi avatar')
  const dialog = h(
    'dialog',
    { class: 'confirm-dialog', 'aria-labelledby': 'av-confirm-title' },
    dialogPreview,
    h('h2', { id: 'av-confirm-title' }, '¿Te quedas con este avatar?'),
    h('p', {}, 'Tu avatar no se podrá cambiar después. Solo un administrador puede reiniciarlo.'),
    h('div', { class: 'row-actions' }, cancelBtn, acceptBtn),
  )

  const closeDialog = (): void => {
    if (typeof dialog.close === 'function') dialog.close()
    else dialog.removeAttribute('open')
  }

  confirmBtn.addEventListener('click', () => {
    if (busy || !isValidAvatar(avatar)) return
    dialogPreview.replaceChildren(avatarCanvas(avatar, 120, 'Tu avatar'))
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    cancelBtn.focus()
  })
  cancelBtn.addEventListener('click', closeDialog)
  acceptBtn.addEventListener('click', async () => {
    if (busy) return
    busy = true
    acceptBtn.disabled = cancelBtn.disabled = confirmBtn.disabled = randomBtn.disabled = true
    status.textContent = 'Guardando…'
    closeDialog()
    try {
      await params.onConfirm({ ...avatar })
      status.textContent = 'Avatar guardado.'
    } catch (err) {
      console.error('avatar: no se pudo guardar', err)
      status.textContent = 'No se ha podido guardar el avatar. Comprueba la conexión y vuelve a intentarlo.'
      busy = false
      acceptBtn.disabled = cancelBtn.disabled = confirmBtn.disabled = randomBtn.disabled = false
    }
  })

  // ---- maquetación ----
  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-avatar' },
      h(
        'header',
        { class: 'screen-head' },
        h('h1', {}, 'Crea tu jugador'),
        h('p', { class: 'lede' }, 'Así te verán tus amigos en el fútbol, el baloncesto y en la casa.'),
      ),
      h(
        'div',
        { class: 'avatar-layout' },
        h(
          'section',
          { class: 'avatar-stage', 'aria-label': 'Vista previa' },
          h('div', { class: 'stage-floor' }, preview),
          randomBtn,
        ),
        h(
          'section',
          { class: 'avatar-controls panel', 'aria-label': 'Opciones del avatar' },
          form,
          h(
            'div',
            { class: 'avatar-confirm' },
            h('p', { class: 'warning' }, h('strong', {}, 'Tu avatar no se podrá cambiar después.'), ' Elige con calma.'),
            confirmBtn,
            status,
          ),
        ),
      ),
      dialog,
    ),
  )
  paint()

  return () => {
    busy = true
    closeDialog()
  }
}
