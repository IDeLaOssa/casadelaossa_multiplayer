import {
  annulMatch,
  getAllowlist,
  resetAvatar,
  resolveDisputed,
  saveAllowlist,
  stuckMatches,
  watchDisputed,
  watchStuckCandidates,
  type MatchWithId,
} from '../../core/admin'
import type { MatchDoc, UserDoc } from '../../core/types'
import { clearMenuPhoto, saveMenuPhoto, watchMenuPhoto } from '../../core/menu-photo'
import { watchUsers } from '../../core/users'
import { gameName } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { confirmDialog } from '../components/modal'
import { h, type Cleanup } from '../dom'
import { compressImage } from '../image'
import { mountAdminTournament } from './admin-tournament'

export type AdminParams = { isAdmin: boolean }

const lines = (s: string): string[] => s.split(/[\s,;]+/).filter((x) => x !== '')

const dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function render(container: HTMLElement, params: AdminParams): Cleanup {
  if (!params.isAdmin) {
    container.replaceChildren(
      h(
        'main',
        { class: 'screen screen-placeholder' },
        h('h1', {}, 'No tienes permisos'),
        h('p', { class: 'lede' }, 'Esta página es solo para el administrador.'),
        h('p', {}, h('a', { href: '#/menu', class: 'link' }, 'Volver al menú')),
      ),
    )
    return () => {}
  }
  let disposed = false
  const users = new Map<string, UserDoc>()
  let disputed: Array<MatchDoc & { id: string }> = []
  const nameOf = (uid: string): string => users.get(uid)?.name ?? uid.slice(0, 6)

  // ---- lista blanca ----
  const emails = h('textarea', { id: 'al-emails', class: 'textarea', rows: 8, spellcheck: false, disabled: true })
  const admins = h('textarea', { id: 'al-admins', class: 'textarea', rows: 3, spellcheck: false, disabled: true })
  const alStatus = h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' }, 'Cargando…')
  const save = h('button', { class: 'btn btn-primary', type: 'submit', disabled: true }, 'Guardar lista')
  const allowForm = h(
    'form',
    { class: 'admin-form' },
    h('label', { class: 'legend', for: 'al-emails' }, 'Correos con acceso (uno por línea)'),
    emails,
    h('label', { class: 'legend', for: 'al-admins' }, 'Administradores (también tienen acceso)'),
    admins,
    h('div', { class: 'row-actions' }, save, alStatus),
  )
  const fill = (al: { emails: string[]; admins: string[] }): void => {
    emails.value = al.emails.join('\n')
    admins.value = al.admins.join('\n')
  }
  getAllowlist()
    .then((al) => {
      if (disposed) return
      fill(al)
      emails.disabled = admins.disabled = save.disabled = false
      alStatus.textContent = `${al.emails.length} correos`
    })
    .catch((err) => {
      console.error('admin: no se pudo leer la lista blanca', err)
      alStatus.textContent = 'No se ha podido leer la lista.'
    })
  allowForm.addEventListener('submit', async (e) => {
    e.preventDefault()
    const list = lines(emails.value)
    if (list.length === 0) {
      alStatus.textContent = 'La lista no puede quedarse vacía.'
      return
    }
    save.disabled = true
    alStatus.textContent = 'Guardando…'
    try {
      const saved = await saveAllowlist(list, lines(admins.value))
      fill(saved)
      alStatus.textContent = `Guardada: ${saved.emails.length} correos, ${saved.admins.length} admin.`
    } catch (err) {
      console.error('admin: no se pudo guardar la lista', err)
      alStatus.textContent =
        err instanceof Error && err.message === 'self-removal'
          ? 'No puedes quitarte a ti mismo de la lista ni de los administradores.'
          : err instanceof Error && err.message === 'mirror-failed'
            ? 'Lista guardada, pero no se ha podido copiar a la base de presencia. Vuelve a guardar; si sigue fallando, revisa que tu correo esté en «admins» de Realtime Database.'
            : 'No se ha podido guardar.'
    } finally {
      save.disabled = false
    }
  })

  // ---- avatares ----
  const avatarList = h('ul', { class: 'admin-users' })
  const paintUsers = (): void => {
    const list = [...users.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'))
    avatarList.replaceChildren(
      ...list.map((u) => {
        const btn = h('button', { class: 'btn btn-ghost btn-small', type: 'button', disabled: !u.avatar }, u.avatar ? 'Reiniciar avatar' : 'Sin avatar')
        btn.addEventListener('click', async () => {
          const ok = await confirmDialog(
            `¿Reiniciar el avatar de ${u.name}?`,
            'La próxima vez que entre tendrá que crear uno nuevo.',
            'Reiniciar',
            true,
          )
          if (!ok || disposed) return
          btn.disabled = true
          try {
            await resetAvatar(u.uid)
          } catch (err) {
            console.error('admin: no se pudo reiniciar el avatar', err)
            btn.disabled = false
          }
        })
        return h('li', { class: 'admin-user' }, avatarThumb(u, 36), h('span', { class: 'admin-user-name' }, u.name), btn)
      }),
    )
  }

  // ---- foto del menú ----
  const photoInput = h('input', { id: 'menu-photo-file', class: 'input', type: 'file', accept: 'image/*' })
  const photoImg = h('img', { class: 'menu-photo-preview', alt: 'Foto actual del menú', hidden: true })
  const photoStatus = h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' })
  const photoRemove = h('button', { class: 'btn btn-ghost btn-small', type: 'button', disabled: true }, 'Quitar foto')
  const showPhoto = (url: string | null): void => {
    if (url) photoImg.src = url
    else photoImg.removeAttribute('src')
    photoImg.hidden = !url
    photoRemove.disabled = !url
  }
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files?.[0]
    if (!file) return
    photoStatus.textContent = 'Guardando…'
    photoInput.disabled = true
    try {
      const dataUrl = await compressImage(file)
      if (disposed) return
      await saveMenuPhoto(dataUrl)
      if (disposed) return
      showPhoto(dataUrl)
      photoStatus.textContent = 'Foto guardada.'
    } catch (err) {
      if (disposed) return
      console.error('admin: no se pudo guardar la foto', err)
      const msg = err instanceof Error ? err.message : ''
      photoStatus.textContent =
        msg === 'no-es-imagen'
          ? 'Ese archivo no es una imagen.'
          : msg === 'imagen-demasiado-grande'
            ? 'La imagen es demasiado grande incluso comprimida.'
            : msg === 'formato-no-soportado'
              ? 'Tu navegador no puede convertir la foto a JPEG.'
              : 'No se pudo guardar la foto.'
    } finally {
      photoInput.disabled = false
      photoInput.value = ''
    }
  })
  photoRemove.addEventListener('click', async () => {
    photoRemove.disabled = true
    photoStatus.textContent = 'Quitando…'
    try {
      await clearMenuPhoto()
      if (!disposed) photoStatus.textContent = 'Foto quitada.'
    } catch (err) {
      console.error('admin: no se pudo quitar la foto', err)
      if (disposed) return
      photoStatus.textContent = 'No se pudo quitar la foto.'
      photoRemove.disabled = false
    }
  })
  const photoBox = h(
    'div',
    { class: 'admin-form' },
    h('label', { class: 'legend', for: 'menu-photo-file' }, 'Foto del menú (se reduce y se comprime sola)'),
    photoInput,
    photoImg,
    h('div', { class: 'row-actions' }, photoRemove, photoStatus),
  )

  // ---- disputas ----
  const disputeList = h('div', { class: 'disputes' })
  const paintDisputes = (): void => {
    if (disputed.length === 0) {
      disputeList.replaceChildren(h('p', { class: 'fine' }, 'No hay partidas en disputa.'))
      return
    }
    disputeList.replaceChildren(
      ...disputed.map((m) => {
        const [p0, p1] = m.players
        const status = h('p', { class: 'form-status', role: 'status' })
        const claim = (p: string): string => {
          const r = m.reports?.[p]
          if (!r) return `${nameOf(p)}: sin reporte`
          const w = r.winner === 'draw' ? 'tablas' : `ganó ${nameOf(r.winner)}`
          return `${nameOf(p)} dice: ${w}`
        }
        const act = (label: string, run: () => Promise<void>, ask: string): HTMLButtonElement => {
          const b = h('button', { class: label === 'Anular' ? 'btn btn-ghost btn-small' : 'btn btn-primary btn-small', type: 'button' }, label)
          b.addEventListener('click', async () => {
            if (!(await confirmDialog(ask, `${gameName(m.game)}: ${nameOf(p0)} contra ${nameOf(p1)}.`, label)) || disposed) return
            for (const x of box.querySelectorAll('button')) x.disabled = true
            status.textContent = 'Guardando…'
            try {
              await run()
            } catch (err) {
              console.error('admin: no se pudo resolver', err)
              status.textContent = 'No se ha podido. Vuelve a intentarlo.'
              for (const x of box.querySelectorAll('button')) x.disabled = false
            }
          })
          return b
        }
        const box = h(
          'article',
          { class: 'dispute' },
          h('h3', {}, `${gameName(m.game)} · ${nameOf(p0)} contra ${nameOf(p1)}`),
          h('p', { class: 'fine' }, m.createdAt?.toDate ? dateFmt.format(m.createdAt.toDate()) : ''),
          h('ul', { class: 'claims' }, h('li', {}, claim(p0)), h('li', {}, claim(p1))),
          h(
            'div',
            { class: 'row-actions' },
            act(`Dar victoria a ${nameOf(p0)}`, () => resolveDisputed(m.id, p0), `¿Dar la victoria a ${nameOf(p0)}?`),
            act(`Dar victoria a ${nameOf(p1)}`, () => resolveDisputed(m.id, p1), `¿Dar la victoria a ${nameOf(p1)}?`),
            act('Tablas', () => resolveDisputed(m.id, 'draw'), '¿Dar la partida por tablas?'),
            act('Anular', () => annulMatch(m.id), '¿Anular la partida? No contará para el ELO.'),
          ),
          status,
        )
        return box
      }),
    )
  }
  paintDisputes()

  // ---- partidas atascadas ----
  let candidates: MatchWithId[] = []
  const stuckList = h('div', { class: 'disputes stuck' })
  const paintStuck = (): void => {
    const list = stuckMatches(candidates)
    if (list.length === 0) {
      stuckList.replaceChildren(h('p', { class: 'fine' }, 'No hay partidas atascadas.'))
      return
    }
    stuckList.replaceChildren(
      ...list.map((m) => {
        const [p0, p1] = m.players
        const status = h('p', { class: 'form-status', role: 'status' })
        const what =
          m.status === 'active'
            ? `Activa desde ${m.createdAt?.toDate ? dateFmt.format(m.createdAt.toDate()) : '¿?'}`
            : 'Terminada, sin ELO aplicado'
        const annul = h('button', { class: 'btn btn-ghost btn-small', type: 'button' }, 'Anular')
        annul.addEventListener('click', async () => {
          const ok = await confirmDialog('¿Anular la partida?', `${gameName(m.game)}: ${nameOf(p0)} contra ${nameOf(p1)}. No contará para el ELO.`, 'Anular')
          if (!ok || disposed) return
          annul.disabled = true
          status.textContent = 'Guardando…'
          try {
            await annulMatch(m.id)
          } catch (err) {
            console.error('admin: no se pudo anular', err)
            status.textContent = 'No se ha podido. Vuelve a intentarlo.'
            annul.disabled = false
          }
        })
        return h(
          'article',
          { class: 'dispute', 'data-match': m.id },
          h('h3', {}, `${gameName(m.game)} · ${nameOf(p0)} contra ${nameOf(p1)}`),
          h('p', { class: 'fine' }, what),
          h('div', { class: 'row-actions' }, annul),
          status,
        )
      }),
    )
  }
  paintStuck()
  // Una activa pasa a atascada con el tiempo, sin que cambie nada en Firestore.
  const stuckTicker = setInterval(paintStuck, 60_000)

  // ---- torneo ----
  const tournamentBox = h('div', { class: 'admin-tournament' })
  const tournament = mountAdminTournament(tournamentBox, { nameOf })

  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-admin' },
      h('div', { class: 'screen-head' }, h('h1', {}, 'Administración')),
      h(
        'div',
        { class: 'admin-layout' },
        h('section', { class: 'panel', 'aria-labelledby': 'adm-tournament' }, h('h2', { id: 'adm-tournament' }, 'Torneo'), tournamentBox),
        h('section', { class: 'panel', 'aria-labelledby': 'adm-disputes' }, h('h2', { id: 'adm-disputes' }, 'Partidas en disputa'), disputeList),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'adm-stuck' },
          h('h2', { id: 'adm-stuck' }, 'Partidas atascadas'),
          h('p', { class: 'fine' }, 'Activas desde hace más de 1 hora o terminadas sin ELO aplicado.'),
          stuckList,
        ),
        h('section', { class: 'panel', 'aria-labelledby': 'adm-allow' }, h('h2', { id: 'adm-allow' }, 'Lista blanca'), allowForm),
        h('section', { class: 'panel', 'aria-labelledby': 'adm-photo' }, h('h2', { id: 'adm-photo' }, 'Foto del menú'), photoBox),
        h('section', { class: 'panel', 'aria-labelledby': 'adm-avatars' }, h('h2', { id: 'adm-avatars' }, 'Avatares'), avatarList),
      ),
    ),
  )

  const unUsers = watchUsers((list) => {
    users.clear()
    for (const u of list) users.set(u.uid, u)
    paintUsers()
    paintDisputes()
    paintStuck()
    tournament.repaint()
  })
  const unStuck = watchStuckCandidates((list) => {
    candidates = list
    paintStuck()
  })
  const unDisputed = watchDisputed((list) => {
    disputed = list
    paintDisputes()
  })
  const unPhoto = watchMenuPhoto(showPhoto)
  return () => {
    disposed = true
    tournament.destroy()
    unPhoto()
    unUsers()
    unDisputed()
    unStuck()
    clearInterval(stuckTicker)
  }
}
