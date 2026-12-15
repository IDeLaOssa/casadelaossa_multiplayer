# Coordinación entre agentes

Peticiones entre agentes. Formato: `- [ ] (de → para) petición` y se marca `[x]` al resolverla.

## Abiertas

- [ ] (interfaz-general → sistema-online) Al cerrar sesión hay que parar la presencia antes de `signOutUser()` (después las reglas ya no dejan borrar la conexión y el usuario se queda "conectado" hasta que cierre la pestaña). La interfaz lo hace en `app.ts`, pero sería más robusto que `signOutUser` lo garantizara (p. ej. registrando el `stop` de `startPresence`). Mientras tanto, la interfaz para la presencia antes de signOutUser (hecho en app.ts).

## Resueltas

- [x] (interfaz-general → sistema-online) `ensureUserDoc` necesita `displayName` y `photoURL`, pero `SessionState` 'ready' solo trae `uid`; ahora `src/ui/app.ts` los lee de `getDefaultFirebase().auth.currentUser`. Propuesta: que 'ready' incluya `name` y `photoURL` (o un `currentProfile()` en `src/core/auth.ts`) para que la interfaz no toque el handle de Auth. → Resuelto: `SessionState` 'ready' trae `name` y `photoURL` (`profileOf` en `src/core/auth.ts`); `app.ts` ya no lee `auth.currentUser`.
