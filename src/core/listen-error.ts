/**
 * Callback de error para los oyentes de Firestore. Al cerrar sesión o si el
 * admin te quita de la lista, las reglas cortan las escuchas con
 * permission-denied: se deja una línea de aviso en vez del "Uncaught Error in
 * snapshot listener" del SDK. Los demás errores se registran como tales.
 */
export function listenError(what: string): (err: unknown) => void {
  return (err) => {
    const code = (err as { code?: string })?.code
    if (code === 'permission-denied' || code === 'unauthenticated') {
      console.warn(`escucha cortada (${what}): sin permiso`)
      return
    }
    console.error(`escucha: error en ${what}`, err)
  }
}
