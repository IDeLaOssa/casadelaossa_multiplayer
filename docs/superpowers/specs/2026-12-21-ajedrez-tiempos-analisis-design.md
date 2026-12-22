# Ajedrez: modos de tiempo y análisis tras la partida — diseño

Aprobado por Iñigo el 2026-12-21 (ideas 19 y 20 del brainstorm de mejoras).

## Por qué

El ajedrez es el juego por turnos del grupo y hoy solo tiene un ritmo (5+3). Queremos más
variedad de partidas (rápidas para un rato, largas para pensar) y que cada uno aprenda de sus
partidas viendo sus fallos y sus aciertos, como en chess.com, sin salir de lo gratuito.

## Objetivos

1. **Modos de tiempo** al retar en ajedrez: **Bala 1+1**, **Blitz 3+2**, **5+3** (por defecto, el
   de siempre) y **Rápida 10+5** (minutos + segundos de incremento por jugada). **Un solo ELO**
   para todos los ritmos (decisión de Iñigo). El ritmo se ve en el reto, en la pantalla VS y en
   la partida (junto a los relojes).
2. **Análisis tras la partida** con Stockfish en el navegador:
   - Botón «🔍 Analizar partida» en la pantalla de resultado de una partida de ajedrez y en cada
     fila de ajedrez del historial del perfil (solo en el perfil propio: las jugadas solo las
     pueden leer los dos jugadores).
   - Tablero de repaso: avanzar/retroceder jugada a jugada (◀ ▶, teclas ← →, tocar una jugada
     de la lista), barra de ventaja, flecha verde con la mejor jugada cuando la jugada hecha no
     lo fue.
   - Clasificación de cada jugada (de los dos jugadores), con su símbolo y color:
     - **!! Brillante** (turquesa): la mejor jugada o casi (pierde < 0,2 peones) que sacrifica
       material sin dejar la posición perdida; no cuenta si ya se ganaba por mucho.
     - **! Genial** (azul): la única jugada buena — es la mejor y la segunda mejor pierde
       ≥ 1,5 peones, o cambia el resultado esperado (victoria → tablas, tablas → derrota).
     - **?! Imprecisión**, **? Error**, **?? Grave** (amarillo, naranja, rojo).
     - El resto, sin marca.
   - Resumen arriba, para cada jugador: «Precisión: 84 % · 1 brillante · 2 geniales · 1 grave».
   - Progreso visible mientras analiza («Analizando… 12/38»); salir cancela el análisis.
   - Objetivo de tiempo: 15–30 s para una partida normal en un iPhone.

## No-objetivos

- ELO por ritmo, apertura con nombre («Defensa siciliana»), libro de aperturas, análisis
  durante la partida (nunca: sería hacer trampa), guardar el análisis en Firebase,
  compartir el análisis, analizar partidas de otros.

## Anti-objetivos

- Que el motor se descargue o arranque al jugar: solo se descarga al pulsar «Analizar».
- Que el análisis bloquee la interfaz: corre en un Web Worker.
- Que se pueda abrir el análisis de una partida en curso.

## Restricciones

- GitHub Pages bajo `/casadelaossa_multiplayer/`, sin cabeceras COOP/COEP: solo sirve la
  versión de un hilo. Se usa **Stockfish 19 lite single** del paquete npm `stockfish@19.0.2`
  (`stockfish-19-lite-single.js` 28 KB + `.wasm` 1,8 MB), copiado a `public/stockfish/` con su
  licencia (GPLv3, `Copying.txt`); el repositorio es público, lo que cumple la licencia.
- Firebase Spark: nada de servidor. Las jugadas ya están en `matches/{id}/messages` (canal por
  turnos, entradas `{t:'move', san}` y otras) y solo las leen los dos jugadores.
- Las reglas de Firestore no cambian: el ritmo viaja en `options.time` del reto y de la
  partida (las reglas ya admiten `options` como mapa ≤ 10 claves y exigen que la partida copie
  las del reto). Partidas antiguas sin `options.time` → 5+3.
- Textos en español; tests con correos y nombres ficticios; iPhone primero.

## Enfoques considerados

- **Motor:** (a) Stockfish lite single en Web Worker, servido como fichero estático — elegido;
  (b) la versión completa con NNUE de 99 MB — inviable en móvil; (c) multihilo — necesita
  COOP/COEP, que GitHub Pages no permite; (d) un servicio externo de análisis — rompe «gratis
  y sin servidor» y saca las partidas fuera.
- **Dónde guardar el ritmo:** (a) `options.time` del reto, con el selector de opciones que ya
  usan las carreras — elegido, sin tocar reglas; (b) un campo nuevo en el reto — exige cambiar
  y desplegar reglas.
- **De dónde salen las jugadas para analizar:** (a) leer `matches/{id}/messages` — elegido:
  funciona al acabar y desde el historial; (b) guardarlas en `sessionStorage` al acabar —
  solo valdría en el mismo navegador y justo después.

## Decisiones del constructor (marcadas como propias)

- Profundidad/tiempo por posición y uso de MultiPV 2 para detectar «genial»; ajustar para
  cumplir 15–30 s en móvil (orientativo: ~250–400 ms por posición).
- Umbrales de pérdida en centipeones (orientativo, estilo chess.com por puntos de
  expectativa de victoria): imprecisión, error y grave; fórmula de precisión a partir de la
  pérdida media.
- Definición operativa de «sacrificio» (p. ej. balance de material tras la línea principal
  de unas pocas jugadas, o pieza que queda atacada sin defensa suficiente).
- Ruta de la pantalla de análisis (p. ej. `#/analisis/<matchId>`) y su diseño visual,
  reutilizando el tablero del ajedrez.

## Respuestas a la revisión del constructor

- **Reloj:** `INITIAL_MS`/`INCREMENT_MS` dejan de ser constantes fijas: el ritmo (`options.time`)
  se pasa a `initialState` y a todo lo que reconstruye la partida, así el juego en vivo y el
  repaso usan el mismo reloj. Sin `options.time` (o con un valor desconocido) → 5+3. (Decisión
  del controlador.)
- **Licencia:** el repositorio `IDeLaOssa/casadelaossa_multiplayer` es público (comprobado), así
  que distribuir Stockfish GPLv3 con su `Copying.txt` cumple la licencia.
- **Finales:** se analizan solo las entradas `move`; las de rendición, tablas y bandera no son
  jugadas. El resultado (mate, rendición, tiempo, tablas) se muestra en el repaso tal cual, y
  la precisión cuenta todas las jugadas hechas por cada jugador. (Decisión del controlador.)
- **Errores:** si las jugadas no se pueden leer (sin permiso, partida inexistente o sin
  jugadas), la pantalla de análisis muestra «No se ha podido cargar la partida» con un botón
  para volver; el botón «Analizar» solo aparece en partidas de ajedrez terminadas
  (`status` distinto de `active`) en las que participo. (Decisión del controlador.)
- **Historial:** las filas del perfil ya llevan el id de la partida (`MatchWithId`).
