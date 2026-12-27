// El estadio de fondo (cielo, focos, grada, valla y césped), dibujado al tamaño
// real del campo y con los colores de la hora.

import type { TimeBand } from './model'

type Palette = { sky: [string, string]; stand: string; wall: string; grass: string; stripe: string; line: string; crowd: number; lamp: string; glow: number }

const PALETTES: Record<TimeBand, Palette> = {
  day: { sky: ['#6cb8ee', '#bfe3f7'], stand: '#1d4694', wall: '#13203f', grass: '#3aa655', stripe: '#48b863', line: '#fff', crowd: 0.55, lamp: '#e6edf7', glow: 0 },
  dusk: { sky: ['#5b3a86', '#f7935a'], stand: '#3a2d6b', wall: '#1d1740', grass: '#2f8a54', stripe: '#3b9a60', line: '#ffeedd', crowd: 0.45, lamp: '#ffe9a8', glow: 0.35 },
  night: { sky: ['#050a1c', '#14224a'], stand: '#152149', wall: '#080e22', grass: '#1d7443', stripe: '#24834e', line: '#dfe9ff', crowd: 0.32, lamp: '#fffbe0', glow: 0.6 },
  dawn: { sky: ['#8fa9dd', '#ffc9a3'], stand: '#35528f', wall: '#1c2850', grass: '#3d9a62', stripe: '#4aaa6e', line: '#fff6ec', crowd: 0.45, lamp: '#fff3d0', glow: 0.18 },
}

const CROWD = ['#ffcc1d', '#fff', '#e8323f', '#8fd3f4', '#ffb3c1', '#3fae5a', '#13203f']

/** Loseta de público, siempre igual. */
function crowd(): string {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let out = ''
  // Todos los círculos quedan enteros dentro de la baldosa de 480 × 88.
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 24; x++) {
      if (rnd() < 0.08) continue
      out += `<circle cx="${(8 + x * 19.8 + (y % 2) * 6 + rnd() * 2).toFixed(1)}" cy="${(y * 22 + 9 + rnd() * 3).toFixed(1)}" r="7" fill="${CROWD[Math.floor(rnd() * CROWD.length)]}"/>`
    }
  }
  return out
}

const PEOPLE = crowd()

function tower(x: number, y: number, p: Palette): string {
  let lamps = ''
  for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) lamps += `<circle cx="${x - 21 + c * 14}" cy="${y - 7 + r * 14}" r="5" fill="${p.lamp}"/>`
  return `<circle cx="${x}" cy="${y}" r="90" fill="url(#bg-glow)" opacity="${p.glow}"/><path d="M${x} ${y + 12}V${y + 80}" stroke="${p.wall}" stroke-width="8"/><rect x="${x - 32}" y="${y - 17}" width="64" height="34" rx="4" fill="${p.wall}"/>${lamps}`
}

export function backdrop(width: number, height: number, horizon: number, band: TimeBand): SVGSVGElement {
  const p = PALETTES[band]
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const hz = Math.round(horizon)
  const roof = Math.round(Math.min(58, hz * 0.4))
  const wall = Math.round(Math.min(44, hz * 0.2))
  const mid = w / 2
  // Filas de público enteras, apoyadas en la valla.
  const seats = Math.max(0, Math.floor((hz - wall - roof - 4) / 22) * 22)
  const seatsY = hz - wall - seats
  const step = Math.max(180, w / 8)
  let stripes = ''
  // Franjas de siega en perspectiva, simétricas respecto al centro.
  for (let i = -8; i <= 8; i += 2) {
    const top = mid + (i - 0.5) * step * 0.62
    const low = mid + (i - 0.5) * step
    stripes += `M${top} ${hz}h${step * 0.62}L${low + step} ${h}H${low}z`
  }
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  el.setAttribute('class', 'squad-bg')
  el.setAttribute('viewBox', `0 0 ${w} ${h}`)
  el.setAttribute('preserveAspectRatio', 'none')
  el.setAttribute('aria-hidden', 'true')
  // Marcado propio; solo entran números.
  el.innerHTML = `<defs><linearGradient id="bg-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sky[0]}"/><stop offset="1" stop-color="${p.sky[1]}"/></linearGradient>
    <radialGradient id="bg-glow"><stop offset="0" stop-color="${p.lamp}"/><stop offset="1" stop-color="${p.lamp}" stop-opacity="0"/></radialGradient>
    <pattern id="bg-crowd" width="480" height="88" patternUnits="userSpaceOnUse" y="${seatsY}">${PEOPLE}</pattern></defs>
    <rect width="${w}" height="${roof}" fill="url(#bg-sky)"/>
    <rect y="${roof}" width="${w}" height="${hz - roof}" fill="${p.stand}"/>
    <rect y="${seatsY}" width="${w}" height="${seats}" fill="url(#bg-crowd)" opacity="${p.crowd}"/>
    <rect y="${roof - 4}" width="${w}" height="8" fill="${p.wall}"/>
    ${tower(w * 0.17, roof * 0.55, p)}${tower(w * 0.83, roof * 0.55, p)}
    <rect y="${hz - wall}" width="${w}" height="${wall}" fill="${p.wall}"/>
    <rect y="${hz}" width="${w}" height="${h - hz}" fill="${p.grass}"/>
    <path class="grass-stripes" d="${stripes}" fill="${p.stripe}"/>
    <path d="M0 ${hz + 24}H${w}" stroke="${p.line}" stroke-width="4"/>
    <ellipse cx="${mid}" cy="${h}" rx="${Math.min(w * 0.3, 560)}" ry="${(h - hz - 24) * 0.55}" fill="none" stroke="${p.line}" stroke-width="4"/>`
  return el
}
