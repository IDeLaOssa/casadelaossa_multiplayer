# Fase 3b: Baloncesto 1v1 — diseño

Aprobado por Iñigo el 2026-12-17 («desde arriba entonces, estoy de acuerdo con tus propuestas»).
Amplía §9.3 del diseño general (`2026-12-15-minijuegos-design.md`).

## Para qué

Quinto juego de la web de minijuegos entre amigos: un 1 contra 1 de baloncesto arcade, rápido
de entender, que se juegue bien entre dos casas con algo de lag. Debe sentirse hermano del
fútbol sala (mismos controles, avatares, pad táctil, indicador de conexión) para que no haya
que aprender nada nuevo.

**Objetivos**
- Partido de 3 minutos o a 21 puntos (lo que antes ocurra); empate → canasta de oro.
- Mover, tirar con medidor, crossover (regate), robar y taponar. Canastas de 2 y 3.
- Que nadie vea cosas imposibles por el lag: «quien toca decide» (lección del air hockey).
- Jugable en ordenador y en móvil (mismo pad que el fútbol).

**No objetivos**
- Vista lateral, saltos, mates animados, faltas, posesión de 24 s, fuera de banda.
- Opciones de reto (no hay porteros que ajustar): el baloncesto no tiene opciones.

**Antiobjetivos** (fracaso aunque funcione)
- Tiros que uno ve entrar y el otro ve fallar, o tapones «fantasma».
- Que tras un rebote defensivo se pueda anotar sin salir (canastas fáciles en bucle).
- Romper el fútbol sala al reaprovechar piezas.

## Enfoques considerados

1. **Desde arriba, como el fútbol (elegido por Iñigo).** Media pista vista en planta; el
   vuelo del balón se ve por su tamaño y su sombra. Movimiento libre en dos ejes para
   desmarcarse. Reaprovecha la mayor parte del fútbol.
2. **Vista lateral con saltos.** Más espectacular (mates, tapones en el aire) pero solo
   izquierda/derecha y casi todo nuevo. Descartado por coste y porque cambia el tipo de juego.
3. **Simulación autoritativa del anfitrión.** Descartado: es lo que dio el lag del air hockey.

## Lo decidido

### Pista y vista
- Media pista horizontal, **canasta a la derecha**, con línea de 3, zona pintada, tablero y
  aro. Proporciones de media pista FIBA (14 m de largo × 15 m de ancho) escaladas.
- Los dos atacan la misma canasta, así que **los dos ven la pista igual** (sin giro por lado,
  a diferencia del fútbol). Tú en amarillo, el rival en rojo, con vuestros avatares y la
  animación de carrera del fútbol.
- Bordes de la pista: paredes donde rebota el balón (arcade, sin fuera de banda).

### Controles (los del fútbol)
- Mover: WASD o flechas / joystick.
- **Tirar: mantener Espacio** (botón «Tirar»). Mientras se mantiene, el jugador se para y una
  aguja sube y baja por un medidor junto a él. Al soltar en la **franja verde**, entra. La
  franja es más estrecha cuanto más lejos se tira y si el rival está encima (tiro
  defendido). Cerca del aro (bandeja) la franja es muy ancha.
- **Crossover: Shift** (botón «Crossover»): quiebro rápido con recarga 2–3 s, igual que el
  regate del fútbol (duelo: si coincide con un robo, el robo falla y el defensor queda
  descolocado).
- **Robar: Q** (botón «Robar»). Si el rival está tirando cerca, el mismo botón **tapona**
  (el botón muestra «Tapón» en ese momento). Así el móvil sigue con tres botones.
- Bajo la pista, el mismo texto breve de controles que en el fútbol.

### Reglas
- 2 puntos dentro de la línea de 3, 3 fuera (según la posición al soltar).
- Saque inicial: el anfitrión, desde arriba de la zona (fuera de la línea de 3).
- **Tras canasta**: saca el otro desde ese mismo punto.
- **Rebote defensivo o robo**: quien recupera debe **sacar el balón fuera de la línea de 3**
  antes de poder tirar (aviso «Saca de la línea de 3» y el botón de tiro no carga). Tras
  rebote ofensivo no hace falta.
- Tiro fallado: el balón rebota en el aro hacia un lado y queda suelto; lo coge quien llegue
  primero.
- Tapón: el balón sale suelto hacia fuera; posesión de quien lo coja (si lo coge el
  defensor, tiene que sacar).
- Fin: a 21 o más puntos, o al acabar los 3 minutos; empate → canasta de oro.

### Red: «quien toca decide»
Misma arquitectura que el fútbol sala (`src/games/futsal/`: controller, roles, protocol,
store), adaptada:
- Cada lado simula su jugador con su entrada. El **dueño del balón** lo simula: quien lo
  lleva, o si está suelto, el último que lo tocó (no hay mitades).
- El **tiro lo decide el navegador de quien tira** al soltar: resultado (entra/falla), puntos
  y trayectoria (incluido el rebote en el aro) viajan en el mensaje, y los dos ven lo mismo.
- El **tapón lo decide el navegador de quien tapona** con lo que ve; el tirador lo acepta si
  llega dentro de una ventana de latencia tras soltar (como el `grab` del fútbol).
- Balón suelto: lo pide quien lo toca (`grab`), juzgado contra la trayectoria reciente; en
  disputa gana quien tocó antes.
- La canasta la detecta el dueño del balón (el tirador) y se la avisa al anfitrión, que la
  suma una sola vez por posesión.
- El **anfitrión** lleva reloj, marcador, canasta de oro, el final y la reanudación tras
  recargar (como en el fútbol).

### Reaprovechamiento
- Se mueven a una carpeta común (`src/games/court/`) las piezas que los dos juegos usan
  igual: pad táctil (con etiquetas configurables), animación de avatares, texturas de
  avatar, formato del reloj, indicador de conexión. El fútbol pasa a importarlas de ahí sin
  cambiar su comportamiento (sus tests siguen pasando).
- Controlador, roles, protocolo y física del baloncesto son propios (`src/games/basketball/`),
  calcados del fútbol donde aplique. No se intenta un «motor genérico» común: el fútbol ya
  funciona y no compensa el riesgo.
- Entrada en el catálogo («Baloncesto», «Uno contra uno a 21», color naranja) con su icono;
  `basketball` ya está en las reglas de Firestore.

## Llamadas de Claude (Iñigo puede corregirlas)
- Medidor de aguja oscilante (no barra de carga como el fútbol): es lo que da «precisión».
- Recarga del crossover 2,5 s y ventanas/medidas iniciales calcadas del fútbol; se ajustan
  probando.
- Paredes en los bordes en lugar de fuera de banda.
- Sin opciones de reto.

## Lo que queda al constructor
- Tamaños exactos (aro, línea de 3, radios), anchura de la franja verde por distancia y por
  defensa, tiempo de vuelo del tiro, reglas del rebote en el aro.
- Formato de los mensajes de red y su validación (como `protocol.ts` del fútbol).
- Pruebas: unitarias de física, reglas, protocolo y roles; e2e con emuladores como la del
  fútbol (partido corto con `bc-match-ms`, por WebRTC y por relé, móvil).
