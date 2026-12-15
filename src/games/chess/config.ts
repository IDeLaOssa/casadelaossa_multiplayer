/** Valores de juego del ajedrez (ajustables). */
export const INITIAL_MS = 300_000
export const INCREMENT_MS = 3_000
/** Margen antes de cantar la bandera del rival (latencia). */
export const FLAG_GRACE_MS = 2_000
/** Cada cuánto se repinta el reloj. */
export const CLOCK_TICK_MS = 100
/** Si una jugada enviada no vuelve por el canal en este tiempo, se desbloquea el tablero. */
export const ECHO_TIMEOUT_MS = 10_000
/**
 * Una bandera del rival contra mi color solo se acepta si mi reloj, tal como
 * lo veo aquí, está a esta cantidad o menos. Con más, se ignora (la partida
 * sigue y, al terminar, los reportes no coinciden: disputa).
 */
export const FLAG_TRUST_MS = 2_000
