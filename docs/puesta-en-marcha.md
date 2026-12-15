# Puesta en marcha

Guía para dejar funcionando la web de minijuegos en Firebase (plan Spark,
gratuito) y GitHub Pages. Se hace una sola vez. En los ejemplos,
`tu-correo@gmail.com` es el correo del administrador y `amigo@gmail.com` el de
un jugador: cámbialos por los reales **solo en la consola de Firebase**, nunca
en este repositorio (es público).

Proyecto de Firebase: `casadelaossa-multiplayer`.
Web publicada: `https://idelaossa.github.io/casadelaossa_multiplayer/`.

## 1. Entrar con Google

1. Abre <https://console.firebase.google.com> y elige el proyecto
   `casadelaossa-multiplayer`.
2. **Authentication → Sign-in method → Añadir proveedor → Google**. Actívalo,
   elige el correo de asistencia y guarda.
3. **Authentication → Configuración (Settings) → Dominios autorizados**:
   pulsa **Añadir dominio** y escribe `idelaossa.github.io`. (`localhost` ya
   viene de serie y sirve para `npm run dev`.)

Si falta este paso, al pulsar «Entrar con Google» la web dice «Esta web no
está autorizada para entrar con Google…».

## 2. Firestore: la lista blanca

1. **Firestore Database → Crear base de datos**, en modo **producción**, en la
   región `europe-west1` (la misma que Realtime Database).
2. **Iniciar colección** con ID `config`.
3. Primer documento con ID `allowlist` y dos campos de tipo **array**:
   - `emails`: un elemento de tipo string por cada correo con acceso, **en
     minúsculas**. Por ejemplo `tu-correo@gmail.com` y `amigo@gmail.com`.
   - `admins`: los correos de administrador (en minúsculas), por ejemplo
     `tu-correo@gmail.com`. Todo admin debe estar también en `emails`.

No hace falta crear índices compuestos: ninguna consulta los usa.

## 3. Realtime Database: el espejo de la lista

La presencia (quién está conectado o jugando) vive en Realtime Database, y
sus reglas solo dejan entrar a los correos de un **espejo** de la lista
blanca. Las claves de RTDB no admiten puntos, así que cada correo se guarda en
minúsculas con **todos** los `.` cambiados por `,`:

| Correo                | Clave en el espejo    |
|-----------------------|-----------------------|
| `tu-correo@gmail.com` | `tu-correo@gmail,com` |
| `ana.perez@gmail.com` | `ana,perez@gmail,com` |

El primer administrador se da de alta a mano (después lo mantiene la web):

1. **Realtime Database → Datos**. La base `casadelaossa-multiplayer-default-rtdb`
   (región `europe-west1`) debe existir; si no, créala en modo bloqueado.
2. Con la base aún vacía, menú **⋮ → Importar JSON** y sube un archivo con:

   ```json
   {
     "allowlist": {
       "tu-correo@gmail,com": true
     },
     "admins": {
       "tu-correo@gmail,com": true
     }
   }
   ```

   (Importar JSON en la raíz **sustituye todo** lo que haya. Si la base ya
   tiene datos, crea a mano los nodos `allowlist` y `admins` con el botón `+`
   y dentro la clave `tu-correo@gmail,com` con valor `true`.)
3. Cuando las reglas estén desplegadas (paso 4), entra en la web como
   administrador, abre **Admin → Lista blanca** y pulsa **Guardar lista**: eso
   copia la lista completa de Firestore al espejo. A partir de ahí, cada vez
   que guardes la lista desde la web se actualizan las dos copias. Si la web
   avisa de que no ha podido copiar la lista a la base de presencia, revisa
   que tu correo esté en `admins` de Realtime Database.

## 4. Desplegar las reglas de seguridad

Las reglas son la única protección del lado del servidor: despliégalas antes
de compartir la web. Desde la carpeta del repositorio, en tu ordenador:

```bash
npm ci
npx firebase login
npx firebase deploy --only firestore:rules,database --project casadelaossa-multiplayer
```

(`--project` hace falta porque el repositorio no lleva `.firebaserc`.)
Repite el `deploy` cada vez que cambien `firestore.rules` o
`database.rules.json`.

## 5. GitHub Pages

1. En GitHub, **Settings → Pages → Build and deployment → Source: GitHub
   Actions**.
2. Cada push a `main` ejecuta `.github/workflows/deploy.yml`: pasa los tests,
   construye `dist/` y lo publica. También se puede lanzar a mano desde
   **Actions → Deploy → Run workflow**.
3. La web queda en `https://idelaossa.github.io/casadelaossa_multiplayer/`.

## 6. Prueba rápida (smoke test)

Hazla con dos cuentas de la lista (por ejemplo, tú en el ordenador y un amigo
en el móvil, o dos navegadores distintos):

1. **Entrar**: «Entrar con Google» con `tu-correo@gmail.com` → crea el avatar
   → llegas al lobby y en la cabecera aparece **Admin**.
2. **Alguien de fuera**: entra con una cuenta de Google que **no** esté en la
   lista → ve «Sin acceso» y no puede leer nada.
3. **Presencia**: con las dos cuentas dentro, cada una ve a la otra conectada
   en el lobby.
4. **Reto**: una reta a la otra al ajedrez → a la otra le aparece el aviso
   con cuenta atrás → **Aceptar** → las dos entran en la partida.
5. **Partida**: jugad unas jugadas; luego una se rinde (o mate del loco:
   1. f3 e5 2. g4 Dh4#).
6. **ELO**: las dos ven la pantalla de resultado con el cambio de ELO
   (±20 en la primera partida); en **Rankings** aparece el nuevo ELO y en el
   perfil la partida en el historial. El ELO se aplica una sola vez aunque
   los dos terminen a la vez.
7. **Admin**: en **Admin** no debería quedar ninguna partida en disputa ni
   atascada.
