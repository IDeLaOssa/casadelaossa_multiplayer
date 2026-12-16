# Interfaz «Estadio»: diseño

Fecha: 2026-12-16 · Estado: pendiente de aprobación
Maquetas aprobadas (lienzo privado de Iñigo): menú inicial, carrusel de juegos, clasificación, amigos y perfil, todo en estilo «Estadio».

## 1. Intención

Antes de añadir los juegos de acción, la web tiene que dar gusto: **dinámica, animada y con aire de videojuego deportivo**, y dejar una base visual en la que cada juego nuevo encaje sin rehacer nada. Hoy la interfaz es correcta pero estática: una rejilla de tarjetas planas, una lista de amigos y avisos discretos.

**Éxito:** al entrar, los amigos ven un menú vivo con su foto de grupo y saben en un vistazo quién está conectado, cómo van en la clasificación y cómo ponerse a jugar. Retar a alguien se hace en uno o dos toques desde el menú o desde Amigos. Cada partida empieza con un «VS» y termina con una celebración.

## 2. Objetivos, no objetivos y anti-objetivos

**Objetivos**
- Estilo «Estadio» en toda la web: césped a rayas, focos, letras de marcador y ámbar.
- Un **menú inicial** nuevo con cuatro pestañas en mosaico: ¡A jugar!! (grande, con foto), Amigos, Clasificación y Perfil.
- Pantallas nuevas o rehechas: **Juegos** (carrusel), **Amigos**, **Clasificación** y **Perfil**, todas con el botón **‹ MENÚ**.
- **Pantalla VS** con cuenta atrás 3-2-1 al empezar cada partida.
- **Celebración del resultado**: confeti al ganar y el ELO animado como un contador.
- **Rótulo de noticias** con resultados y rachas recientes del grupo.
- Restyle al nuevo estilo de las pantallas que se quedan: login, sin acceso, error, editor de avatar, partida, admin y avisos de reto.

**No objetivos**
- Sonidos (descartados por Iñigo).
- Juegos nuevos, y cambios en la lógica del ajedrez, los retos, el ELO o la presencia.
- Espectar partidas ajenas.

**Anti-objetivos** (un fracaso aunque funcione)
- Que la web cargue o vaya lenta, sobre todo en el móvil.
- Que una animación tape, retrase o confunda el flujo de reto, aceptación y partida.
- Que deje de verse bien en el móvil (360 px).
- Que la foto del grupo acabe en el repositorio público.
- Que se rompa algo de lo que ya funciona: los 125 tests de la app y los 157 de reglas siguen en verde.

## 3. Restricciones

- Mismo stack: Vite + TypeScript, pantallas con el helper `h()` de `src/ui/dom.ts`, sin framework de UI. Animaciones con CSS (y JS mínimo solo donde haga falta: contador, confeti, carrusel).
- Firebase en plan Spark, sin Cloud Functions ni Storage. Las reglas son la única protección del servidor.
- `src/core` solo admite **añadidos** pequeños (lecturas nuevas, helpers puros), nunca cambios de comportamiento.
- Respetar `prefers-reduced-motion`: sin movimiento decorativo, solo cambios de estado.
- Todo el texto en español.

## 4. Enfoques considerados

1. **Rediseñar las pantallas existentes con CSS y animaciones propias, sin librerías** (elegido). Aprovecha que la web ya está hecha así y solo cambia la parte visual. Es ligero y arriesga poco.
2. **Rehacer la interfaz con React o Svelte.** Daría más facilidad con las animaciones, pero obligaría a reescribir y volver a probar todas las pantallas. No compensa.
3. **Hacer el menú dentro de Phaser.** Quedaría muy de videojuego, pero complica los formularios, las listas y la accesibilidad. Descartado.

Iñigo dejó el «cómo» en manos de Claude, y se va con el 1.

## 5. Sistema visual

- **Colores:**
  - fondo de césped a rayas `#14532d` / `#166534`;
  - paneles `#0a1f12` (semitransparentes);
  - marcadores en negro `#000` con borde `#333`;
  - acento ámbar `#ffd23f`;
  - verde «libre» `#4ade80`, ámbar «jugando» `#fbbf24`, gris «desconectado» `#9ca3af`;
  - victoria `#4ade80`, derrota `#f87171`, tablas `#e5e7eb`;
  - cada juego conserva su color propio del catálogo.
- **Tipografía:** Anton para títulos y cifras, en mayúsculas; Barlow para el texto. *Decisión de Claude:* se sirven desde el propio sitio con los paquetes `@fontsource` (sin pedir nada a Google en cada visita).
- **Ambiente:** dos focos que parpadean suave arriba, círculo central del campo de fondo, sombras duras «de pegatina» en los botones.
- **Movimiento:** hover con elevación, iconos que botan, puntos de presencia que laten, entradas escalonadas de las listas y transición de pantalla corta (fundido o deslizamiento de unos 200 ms). Todo en CSS salvo lo indicado.

## 6. Pantallas

Todas comparten una cabecera: logo «CASA DE LA OSSA», la ficha `NOMBRE · ELO global`, el enlace **Admin** (solo administradores) y **Salir**. Fuera del menú, la cabecera añade a la izquierda el botón amarillo **‹ MENÚ**. Durante una partida en curso no hay botón de menú: se sale rindiéndose, como ahora.

### 6.1 Menú inicial (`#/menu`, nueva portada)
`#/lobby` redirige aquí.

- **Saludo:** «Hola, {nombre}».
- **Mosaico de cuatro pestañas** (en escritorio, rejilla de 10 columnas y 2 filas):
  - **¡A jugar!!** (5 columnas, 2 filas):
    - Fondo: la foto del grupo, encuadrada en las personas, con el degradado oscuro arriba y abajo de la maqueta. Sin foto, un degradado verde y ámbar.
    - Contenido: línea «7 JUEGOS · N AMIGOS LIBRES», título enorme «¡A JUGAR!!», los iconos de los juegos botando y el botón «ELEGIR JUEGO» que late. Un balón cruza rodando.
    - Lleva a Juegos.
  - **Amigos** (3 columnas, 2 filas):
    - Cabecera con «N conectados · ver todos ›», que lleva a Amigos.
    - Lista de amigos ordenada: libres, luego jugando, luego desconectados. Los que no caben no se muestran.
    - Cada amigo: avatar, nombre y estado con su punto de color (latiendo si está conectado). Los libres llevan un botón **Retar**, que abre el selector de juego del flujo actual de reto.
  - **Clasificación** (2 columnas, 1 fila): mini podio del ranking global con los 3 primeros; las barras crecen al aparecer. Lleva a Clasificación.
  - **Perfil** (2 columnas, 1 fila): tu avatar, tu ELO global y tu racha actual con la llama animada (si la racha es de 2 o más). Lleva a tu Perfil.
- **Rótulo de noticias** fijo abajo (ver 6.8).

### 6.2 Juegos (`#/juegos` y `#/juegos/{game}`)
Es el carrusel de la maqueta.

- **Ficha del juego seleccionado**, en grande:
  - nombre, descripción y «JUEGO n DE 7»;
  - el icono gigante balanceándose, sobre un fondo de rayos girando en el color del juego;
  - tres cifras: tu ELO en ese juego, tus partidas y los rivales libres;
  - el botón **JUGAR**, que late.
- **Navegación:** flechas ‹ ›, las 7 miniaturas debajo y las flechas del teclado. En táctil también se desliza. *Decisión de Claude:* el deslizamiento es parte del alcance, porque el móvil llega después y sale barato.
- **Juegos que no existen todavía:** cifras «—» y botón gris «PRÓXIMAMENTE», desactivado.
- **JUGAR** abre un selector con los **amigos libres**; al elegir uno se envía el reto con el flujo de reto saliente actual. Sin amigos libres: «No hay nadie libre ahora mismo».
- La URL refleja el juego elegido para que recargar no lo pierda.

### 6.3 Amigos (`#/amigos`)
- **Chips «Retar a:»** con los juegos. Solo se pueden pulsar los disponibles, y el primero disponible viene seleccionado.
- **Rejilla de fichas** con todos los amigos, ordenados igual que en el menú. Cada ficha:
  - avatar grande con el punto de presencia, nombre, estado y ELO en el juego elegido;
  - los libres llevan el botón «Retar a {juego}», que dispara el flujo de reto saliente;
  - los desconectados aparecen atenuados.
- Si tú estás en una partida a medias, los botones Retar se desactivan, como hoy en el lobby.

### 6.4 Clasificación (`#/rankings` y `#/rankings/{game}`)
Sustituye a la pantalla actual.

- **Pestañas:** Global y los 7 juegos. Se mantiene la regla actual de qué cuenta para el global.
- **Podio** con los 3 primeros: avatar, nombre y ELO. Las columnas crecen escalonadas y el primero lleva una corona que se balancea.
- **Tabla** con el resto: puesto, jugador, ELO, partidas y **tendencia**. Tu fila va resaltada en ámbar.
- **Tendencia:** la suma de los cambios de ELO del jugador en ese juego durante los últimos 7 días, con flecha verde o roja, o «—». En Global no hay columna de tendencia.
- Con menos de 3 jugadores clasificados, el podio muestra solo los que haya. Sin nadie: «Todavía nadie ha jugado a {juego}».
- Pulsar un jugador abre su perfil.

### 6.5 Perfil (`#/profile/{uid}`)
- **Tarjeta dorada:**
  - avatar real flotando;
  - nombre, ELO global y puesto global;
  - racha actual (solo si es de 2 o más);
  - ganadas, tablas y perdidas sumadas de todos los juegos.
- **Gráfica del ELO** del juego seleccionado a lo largo de sus últimas partidas. Se dibuja sola al aparecer. Por defecto, el juego con más partidas; un selector permite cambiarlo.
- **«ELO por juego»:** barras para los 7 juegos, con «—» donde no hay partidas.
- **«Últimas partidas»:** las 10 más recientes. Cada una con un cuadro V, E o D, rival, juego, cómo terminó y el cambio de ELO coloreado. Entran escalonadas.
- **Perfil de otro jugador:** además, un botón «Retar» si está libre.

### 6.6 Pantalla VS
- **Cuándo aparece:** a pantalla completa, al entrar en una partida nueva y antes de mostrar el juego.
- **Contenido:**
  - los dos avatares grandes enfrentados, entrando desde los lados;
  - nombres, ELO de cada uno en ese juego y el icono del juego;
  - un «VS» que palpita en el centro y la cuenta atrás 3-2-1-¡YA!
- **Duración:** unos 3,5 s en total.
- **Cuándo no aparece:** al reanudar una partida tras recargar, ni en partidas ya terminadas. *Decisión de Claude:* solo aparece si la partida se creó hace menos de 20 s y no está marcada como vista en `sessionStorage`. Así, una pestaña nueva a mitad de partida no la repite.
- **Reloj del ajedrez:** el juego se monta **después** de la cuenta atrás, para que no corra mientras dura. *Decisión de Claude:* los dos jugadores la ven a la vez, pero su final no se sincroniza entre ellos. Un desfase de unos cientos de milisegundos es aceptable, porque el reloj del ajedrez solo cuenta el tiempo de cada jugada.
- **Movimiento reducido:** con `prefers-reduced-motion`, una tarjeta VS estática durante 1,5 s.

### 6.7 Resultado (rehecho)
- **Victoria:** cartel «¡HAS GANADO!», ráfaga de confeti de los colores del juego y el ELO contando del valor viejo al nuevo, con «+N» en verde.
- **Derrota:** cartel «HAS PERDIDO» con una sacudida breve y el contador bajando, con «−N» en rojo.
- **Tablas:** cartel neutro.
- **Racha:** con 2 o más victorias seguidas, aparece la insignia «Racha de N».
- **Estados intermedios:** se conservan los textos de esperando, aplicando, disputa y anulada, sin celebración hasta que el estado sea `applied`.
- **Botones:** **Revancha** (como hoy), **‹ MENÚ** y «Ver clasificación».
- **Confeti:** canvas propio, ligero, unos 2 s, sin librería.
- **Movimiento reducido:** sin confeti ni sacudida; el contador salta directamente al valor final.

### 6.8 Rótulo de noticias
- **Dónde:** una franja negra con borde ámbar abajo del menú, con texto en ámbar desplazándose en bucle.
- **Qué muestra:**
  - las **10 últimas partidas aplicadas** del grupo: «ANA GANA A LUIS · AJEDREZ · +18», o «TABLAS ENTRE…» en caso de empate;
  - las **rachas de 3 o más** victorias activas: «PABLO, RACHA DE 4 VICTORIAS».
- **Cuándo se oculta:** si no hay nada que mostrar.
- **Movimiento reducido:** el rótulo no se mueve y muestra el elemento más reciente.
- **Datos:** salen de `watchRecentMatches`, la consulta descrita en la sección 7.

### 6.9 Avisos de reto (restyle)
- **Reto entrante:** se muestra como un marcador negro con «RETO DE {NOMBRE} · {JUEGO}», ANA VS TÚ con el VS parpadeando y «ACEPTAR · 00:24». El comportamiento no cambia, incluido que Aceptar se desactiva si el retador se desconecta.
- **Reto saliente:** se restyla igual que el entrante, con el mismo comportamiento.

### 6.10 Resto de pantallas (restyle)
- **Pantallas que solo cambian de estilo:** login, sin acceso, error de sesión, editor de avatar, partida y admin. No cambia su comportamiento.
- **Admin, sección nueva «Foto del menú»:**
  - Permite elegir una imagen. El navegador la redimensiona a 1200 px de ancho como máximo, la recomprime en JPEG con calidad decreciente hasta que quepa y la guarda.
  - Muestra una vista previa y tiene un botón «Quitar foto».

## 7. Datos y reglas

**Definiciones** (*decisiones de Claude*):
- **Racha:** victorias seguidas del jugador **en todos los juegos juntos**, contando desde su partida aplicada más reciente. Unas tablas o una derrota la cortan. Las partidas anuladas no cuentan.
- **Tendencia y rótulo:** salen de una sola consulta del grupo, `watchRecentMatches`. Lee las partidas con `finishedAt` de los últimos 7 días, con un filtro de rango sobre un único campo, que no necesita índice compuesto, y filtra `status == 'applied'` en el cliente. Con 10 amigos son pocas lecturas. Las rachas del rótulo se calculan con esas mismas partidas, así que una racha más vieja que 7 días puede salir más corta. Se acepta.
- **Gráfica y últimas partidas del perfil:** salen de `listMatchesOf(uid)`, que ya existe.

- **Documento nuevo `config/menuPhoto`:** `{ data: string, updatedAt: timestamp }`, donde `data` es un JPEG en base64 (`data:image/jpeg;base64,…`).
- **Reglas:**
  - lectura para cualquier miembro (`allowed()`);
  - escritura, creación y borrado solo para el admin, con exactamente esas claves;
  - `data` es un string que empieza por `data:image/jpeg;base64,` y no pasa de 700 000 caracteres;
  - `updatedAt == request.time`.
  - Todo esto con tests de reglas.
- **Lecturas nuevas en `src/core`:**
  - `watchMenuPhoto` y `saveMenuPhoto` / `clearMenuPhoto`, en admin;
  - `watchRecentMatches(sinceMs)`, para el rótulo y la tendencia.
- **Helpers puros**, con tests unitarios:
  - racha actual de un jugador;
  - tendencia de 7 días;
  - serie de puntos ELO para la gráfica, que se reconstruye hacia atrás desde el rating actual con `eloDelta`;
  - textos del rótulo;
  - índice circular del carrusel.
- **No cambia** el modelo de partidas, retos, usuarios ni presencia.

### 6.11 Cuántos toques cuesta retar (*decisiones de Claude*)
- **Desde Amigos:** el juego ya está elegido en los chips, así que pulsar «Retar a {juego}» **envía el reto al instante**. El aviso de reto saliente permite cancelarlo durante sus 30 s.
- **Desde el menú (pestaña Amigos) y desde un perfil:** «Retar» abre el selector de juego del flujo actual. Son dos toques.
- **Desde Juegos:** JUGAR, luego elegir al amigo, y el reto se envía. Son dos toques.
- **Opciones de partida:** de momento solo existe el ajedrez, con un tiempo fijo. Cuando un juego tenga opciones, las pedirá el selector de ese flujo.

## 8. Adaptación al móvil

- **Hasta unos 900 px:**
  - el mosaico del menú pasa a una columna: ¡A jugar!!, Amigos, y Clasificación y Perfil una al lado de la otra;
  - el carrusel ocupa todo el ancho y las miniaturas se desplazan en horizontal;
  - las fichas de Amigos pasan a 2 columnas, y a 1 en 360 px;
  - la tabla de Clasificación se desplaza dentro de su caja.
- Todos los objetivos táctiles miden 44 px o más.
- La pantalla VS y el resultado caben en vertical.

## 9. Accesibilidad

- Botones y enlaces reales (`<button>`, `<a href>`) y foco visible.
- El carrusel se maneja con el teclado y anuncia el juego elegido con `aria-live`.
- La cuenta atrás VS y el resultado usan `role="status"`.
- El contraste del texto es de 4,5:1 o más; sobre la foto, el degradado lo garantiza.
- Las animaciones decorativas se desactivan con `prefers-reduced-motion`.

## 10. Pruebas

- **Tests unitarios:** los helpers puros, el router (rutas nuevas y la redirección de `#/lobby`) y la lógica del carrusel.
- **Tests de interfaz con jsdom:**
  - cada pantalla nueva pinta lo esencial y su botón ‹ MENÚ lleva a `#/menu`;
  - Retar dispara el flujo de reto;
  - la pantalla VS no aparece al reanudar.
- **Tests de reglas:** `config/menuPhoto`. Se añade junto a `config/allowlist`.
- **Foto en las pruebas:** una imagen generada durante el test. En el repositorio nunca hay una foto real: la sube el admin después de desplegar.
- **Prueba de punta a punta** con Playwright y emuladores:
  - menú, Juegos, reto, VS, mate del loco, resultado con contador y rótulo con la partida;
  - capturas de escritorio y móvil de cada pantalla para la revisión.
- Los tests existentes se mantienen en verde; los de las pantallas rehechas se adaptan sin perder lo que comprueban.

## 11. Reparto

Lo construye el agente **interfaz-general**, con subagentes y revisión como en la fase 1. Las maquetas del lienzo son la referencia visual. Los textos de ejemplo de las maquetas («Hola, Iñigo», los nombres) se sustituyen por los datos reales.

## 12. Queda al criterio de quien lo construya

- La organización interna del CSS: un archivo por pantalla o secciones en `styles.css`.
- La forma exacta de los iconos de los juegos, siempre que sigan siendo SVG de trazo y se reconozcan.
- Los tiempos y curvas concretos de cada animación, dentro del ambiente descrito.
- El texto exacto de los estados vacíos, en el tono de la web.
