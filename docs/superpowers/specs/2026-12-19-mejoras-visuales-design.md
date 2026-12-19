# Mejoras visuales de los juegos — diseño

Pedido por Iñigo el 2026-12-19: «haz las ideas 1,2,3,5,6,7,8,10,11,12,13» más las dos mejoras del
ajedrez que pidió (piezas capturadas y flechas con clic derecho, «como en chess.com»).

## Para qué

Que cada partida se vea y se entienda mejor sin cambiar las reglas ni la red: más información
útil en pantalla (material, flechas de análisis, trayectoria del tiro, dónde está el rival) y
más «sensación» en los momentos clave (gol, canasta, derrape), y un resumen al acabar.

**Antiobjetivos**
- Cambiar cómo se juega o cómo se sincroniza (nada de esto viaja por la red salvo lo ya
  existente; las estadísticas se calculan en cada navegador).
- Bajar los fps en móvil (efectos baratos, con tope de partículas).
- Romper la e2e de ningún juego.

## Lo decidido

### Ajedrez
- **Piezas capturadas** bajo el nombre de cada jugador (las que ha capturado él), en glifos
  pequeños agrupados y ordenados por valor (peón, caballo, alfil, torre, dama), y la ventaja de
  material «+N» junto al que va por delante (valores 1/3/3/5/9). Se calcula de la posición, así
  que vale también tras recargar.
- **Flechas y marcas con el botón derecho** (solo ratón): arrastrar con el derecho de una casilla
  a otra dibuja una flecha (repetirla la quita); clic derecho sin arrastrar marca la casilla en
  rojo (repetir la quita); un clic izquierdo en el tablero o una jugada nueva las borra todas.
  Son solo locales (no se envían al rival). Se dibujan en una capa SVG encima del tablero, sin
  bloquear los clics. Sin menú contextual del navegador sobre el tablero. En táctil no hay.
- Ideas 1 (lista de jugadas), 2 (rey en jaque en rojo) y 3 (reloj rojo bajo 20 s): **ya
  existen** en el ajedrez actual (`.chess-moves`, `.chess-sq.check`, `.chess-clock.low`). Se
  comprueba que se ven en escritorio y en móvil; si en móvil la lista queda oculta o cortada, se
  arregla. No se rehacen.

### Fútbol sala
- **5. Flecha de chute**: mientras se carga el chute, una flecha delante del jugador propio en la
  dirección del chute, cuya longitud crece con la carga (sustituye o acompaña a la barra actual).
  Solo la del jugador propio.
- **6. «¡GOL!»**: rótulo grande animado unos instantes al marcar (cualquiera de los dos), con el
  marcador que «salta»; y **estela del balón** cuando va rápido (por encima de un umbral).

### Baloncesto
- **7. Arco del tiro**: mientras cargo el tiro, una curva punteada desde mi jugador hasta el aro
  (vista desde arriba: arco con la altura sugerida por el grosor/escala de los puntos), que
  cambia de color según la aguja esté en la franja verde o no.
- **8. «+2» / «+3»** flotando sobre el aro al encestar (para las dos canastas).

### Carreras
- **10. Flecha hacia el rival** en el borde de la vista cuando su coche no se ve, apuntando a él,
  con la distancia en segundos (la misma diferencia del HUD).
- **11. Mejor vuelta y última vuelta** en el HUD (la mía), con «—» hasta completar una.
- **12. Partículas al derrapar**: polvo marrón en tierra (Amorebieta), nieve blanca en nieve/
  hielo (Rovaniemi), humo gris claro en asfalto; desde las ruedas traseras cuando `skid` es alto.
  Tope de partículas para no bajar los fps.

### 13. Estadísticas al terminar (todos los juegos)
- La pantalla de resultado muestra una tabla «Tú / Rival» con las estadísticas de la partida,
  cuando el juego las da:
  - Ajedrez: jugadas, capturas, ventaja de material final.
  - Fútbol sala: goles, tiros, posesión (%).
  - Baloncesto: puntos, tiros, acierto (%), triples.
  - Air hockey: goles, golpes al disco, velocidad máxima del disco.
  - Carreras: tiempo total, mejor vuelta, tiempos por vuelta (míos) y tiempo del rival.
- El juego las pasa en `session.finish({ ..., stats })` y la pantalla de partida las guarda en
  `sessionStorage` por partida para la pantalla de resultado. **No se guardan en Firestore** (no
  cambian las reglas). Si se abre el resultado en otro dispositivo o desde el historial, no hay
  tabla.
- Cada navegador cuenta lo que ve: si con lag un número difiere entre los dos jugadores, se
  acepta (es un resumen, no el resultado).

## Llamadas de Claude (Iñigo puede corregirlas)
- Flechas del ajedrez solo con ratón.
- Ideas 1–3 ya existían: solo se revisan.
- Estadísticas solo en el navegador (sessionStorage), no en el historial.
- Qué estadísticas tiene cada juego (lista de arriba).
- Las flechas de ajedrez en verde/naranja translúcido como en las webs de ajedrez habituales.

## Lo que queda al constructor
- Tamaños, colores, duraciones de animación, umbrales de estela y partículas.
- Formato exacto del contrato `stats` (filas etiquetadas tú/rival).
- Pruebas: unitarias de material/capturas, flechas (estado y gestos), estadísticas de cada
  juego, y que la pantalla de resultado pinta la tabla; capturas a mano de cada efecto; las
  e2e de cada juego siguen en verde.
