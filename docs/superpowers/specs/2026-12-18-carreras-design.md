# Fase 4: Carreras 1v1 — diseño

Aprobado por Iñigo el 2026-12-18 (choques «A», vista previa de circuitos, primero 1v1 y salas
de hasta 4 en una fase posterior, cámara que sigue al coche con minimapa).
Amplía §9.4 del diseño general (`2026-12-15-minijuegos-design.md`) y lo cambia en dos puntos:
física propia en vez de Matter, y se descartan el billar y el fútbol de cartas.

## Para qué

Sexto juego de la web de minijuegos entre amigos: carreras de coches vistas desde arriba, con
derrapes, que se jueguen bien entre dos casas con 100–200 ms de ping. Iñigo lo prioriza sobre el
billar y el fútbol de cartas, que **no se harán**. Más adelante quiere carreras de más de 2
(fase aparte de «salas de hasta 4»), así que esta fase deja el coche, la red y la clasificación
pensados para N jugadores, aunque solo se juegue 1v1.

**Objetivos**
- Carrera a 3 vueltas en uno de 4 circuitos originales; gana quien cruza antes la meta.
- El volante responde al instante aunque haya lag (cada uno manda en su coche).
- Choques entre coches (empujones suaves) y contra muros.
- Al retar, elegir circuito viendo una **vista previa** de cada uno.
- Jugable en ordenador y en móvil.

**No objetivos**
- Más de 2 jugadores (fase posterior), objetos/turbos/armas, elegir coche, editor de
  circuitos, mejores tiempos/récords por circuito, fantasmas, sonido.

**Antiobjetivos** (fracaso aunque funcione)
- Que gane el que tiene mejor conexión, o que los dos vean ganadores distintos.
- Que un choque con lag lance tu coche fuera de la pista o lo bloquee contra un muro.
- Atajos: que compense cortar por fuera de la pista, o que cuente una vuelta sin recorrerla.
- Romper los otros juegos o el flujo de retos.

## Enfoques considerados

1. **Cada uno manda en su coche (elegido).** Cada navegador simula su coche con su entrada y
   envía posición/velocidad/ángulo unas 30 veces/s; el coche rival se dibuja interpolado
   (unos ms por detrás). Es la arquitectura del fútbol y el baloncesto, más sencilla aún porque
   no hay balón compartido.
2. **Anfitrión autoritativo.** Descartado: el invitado notaría su volante con el retraso del
   ping (lo que pasó en el air hockey).
3. **Lockstep determinista.** Descartado: un tic de lag congela a los dos.

Física: **propia, escrita a mano** (como air hockey/fútbol), en vez de Matter como decía el
diseño general: más fácil de ajustar y de probar con tests, y no hace falta un motor de
cuerpos rígidos para coches contra muros y un círculo/caja contra otro. (Llamada de Claude.)

## Lo decidido

### Vista y cámara (decidido por Iñigo)
- Desde arriba, pista en horizontal en el mundo. **La cámara sigue a tu coche** con zoom (el
  coche se ve grande); mira un poco por delante en la dirección de avance y se aleja algo al
  ir rápido. **No gira** con el coche (la pista no rota).
- **Minimapa arriba** (esquina superior derecha) con el trazado entero y los dos coches.
- Al cruzar tú la meta, mientras llega el rival, la cámara se aleja hasta mostrar el circuito
  entero con los dos coches.

### Coches
- Un coche por jugador, mismo modelo para los dos (sin elegir coche). Tú con tu color
  (amarillo), el rival en rojo, como en los otros juegos; vuestro **avatar pequeño encima**.
- Física arcade: aceleración, velocidad máxima, freno/marcha atrás, giro dependiente de la
  velocidad y **derrape** (agarre lateral limitado: si giras fuerte a mucha velocidad, el coche
  desliza y deja marcas en el suelo).
- **Suelos**: asfalto (agarre alto), tierra (agarre bajo, más derrape), hielo (casi sin
  agarre), hierba/arena fuera de pista (frena mucho y limita la velocidad).
- **Fuera de pista** (pedido por Iñigo, en lugar de puntos de control): a los lados de la pista
  hay una franja de hierba/arena donde el coche va mucho más lento. Esa lentitud es lo que
  quita las ganas de atajar: cortar por fuera nunca debe ser más rápido que ir por la pista.
  Donde un atajo seguiría compensando (p. ej. el interior del óvalo), el trazado lo evita con
  un muro o un obstáculo en medio.
- **Muros** solo en el borde exterior del recinto y en esos obstáculos: rebotas y pierdes
  velocidad; nunca te quedas atascado dentro.

### Choques entre coches (opción «A» de Iñigo)
- Cada lado calcula el choque **en su coche** contra el coche rival tal como lo ve (posición
  interpolada). Solo se aplica el empujón a tu coche; el rival aplica el suyo en su navegador.
- Empujones **suaves**: el impulso se limita para que un choque mal visto por el lag no te
  saque de la pista ni te meta en un muro.
- Se acepta que, con lag, uno note un toque que el otro vio algo distinto.

### Controles
- Ordenador: acelerar W/↑, frenar y marcha atrás S/↓, girar A/D o ←/→, **freno de mano
  Espacio** (pedido por Iñigo): mientras se mantiene, las ruedas traseras pierden agarre y el
  coche frena un poco y gira más, para derrapar combinándolo con el giro; al soltar recupera
  el agarre poco a poco. Deja marcas en el suelo.
- Móvil: dos botones a la izquierda para girar (◀ ▶) y a la derecha «Frenar» (mantener: frena
  y, parado, marcha atrás) y «Derrapar» (freno de mano). **En el móvil el coche acelera solo** mientras no frenas (así basta
  con dos pulgares); en el ordenador no.
- Bajo el juego, el mismo texto breve de controles que en los otros juegos.

### Circuitos (nombres de Iñigo, inspirados en carreras reales)
1. **Indianápolis** — óvalo de asfalto con cuatro curvas peraltadas, muy rápido, para aprender.
2. **Mónaco** — callejero de asfalto: curvas de 90°, una horquilla muy cerrada, chicane junto
   al puerto; estrecho y técnico.
3. **Amorebieta** — tierra, curvas amplias para derrapar.
4. **Rovaniemi** — rally sobre nieve y hielo en Laponia (como el Rally Ártico de Finlandia):
   pista nevada con placas de hielo en algunas curvas, entre bosque. (Nombre propuesto por
   Claude a petición de Iñigo, que quería algo parecido a una carrera real.)

Cada circuito se define como datos (línea central como lista de puntos + anchura, tramos de
suelo, posición de salida/meta), de los que salen muros, dibujo, minimapa
y vista previa. Trazados propios, que recuerdan al lugar real (el óvalo, la horquilla de
Mónaco) sin calcarlo, y nada copiado de juegos existentes.

### Reglas de la carrera
- **3 vueltas.** Salida con los dos coches en parrilla, uno al lado del otro (anfitrión a la
  izquierda), y cuenta atrás 3-2-1-¡Ya! marcada por el anfitrión.
- **Sin puntos de control** (decisión de Iñigo). Por dentro, el juego sigue cuánto llevas
  recorrido a lo largo de la pista (lo necesita igualmente para la posición 1.º/2.º y la
  distancia al rival): una vuelta cuenta al cruzar la meta hacia delante habiendo recorrido
  casi toda la vuelta, para que ir y volver por la meta no sume vueltas. No se ve nada de esto
  en pantalla.
- **Gana quien tenga menor tiempo de carrera**, medido por cada uno en su navegador desde la
  salida común. Cada uno avisa al anfitrión de su tiempo al terminar; el anfitrión decide y lo
  comunica (los dos ven el mismo ganador). Empate exacto (mismo ms) → empate.
- Si el segundo no termina **30 s después** de que cruce el primero, la carrera acaba y gana
  el primero.
- Rendirse: botón como en los otros juegos (gana el otro). Abandono/recarga: como en el
  fútbol (el anfitrión manda en el estado de carrera; quien recarga vuelve a su coche donde
  estaba, con su vuelta y su recorrido).
- Si el coche queda volcado/atascado o muy lejos de la pista no hace falta reaparecer: los
  muros lo impiden. (Si al probar hace falta, se añade «volver a la pista».)

### HUD
- Vuelta «2/3», tu tiempo, tu posición (1.º/2.º), distancia al rival en segundos (+1,4 s /
  −0,8 s, medida sobre el recorrido), indicador de conexión como en los otros juegos, botón de
  rendirse.

### Vista previa de circuitos (pedida por Iñigo)
- Al retar a alguien a «Carreras», la opción «Circuito» se elige en una **fila de tarjetas**
  (no un desplegable): cada tarjeta dibuja el trazado en pequeño con la meta marcada y un
  cochecito dando vueltas, más el nombre, el suelo y «rápido» / «técnico». Una tarjeta
  «Al azar» con un «?» al final. Preseleccionado Indianápolis.
- Quien recibe el reto ve también el circuito elegido (nombre y miniatura) en el aviso.
- «Al azar» se resuelve en los dos navegadores a partir del id de la partida (misma semilla →
  mismo circuito), sin escribirlo en Firestore (las reglas exigen que las opciones de la
  partida sean las del reto). Los dos ven el circuito resultante en la pantalla VS. Una
  revancha de «Al azar» sortea otro circuito.
- Para esto el contrato de juego (`GameOption`) gana una forma opcional de pintar una
  miniatura por opción; los juegos que no la usan siguen con desplegable. Sin cambios en las
  reglas de Firestore (las opciones ya son un mapa libre de hasta 10 claves).

### Pensado para N jugadores (sin hacerlo aún)
- Estado de carrera, clasificación y mensajes indexados por jugador (no «yo/rival» fijo);
  parrilla con hasta 4 huecos; los cálculos de posición y diferencias valen para N.
- Lo que NO se toca en esta fase: retos, partidas, ELO, reglas de Firestore y conexión siguen
  siendo de 2.

### Catálogo
- «Carreras» ya está en el catálogo como próximamente; pasa a jugable con su icono.
- **Se quitan del catálogo** el billar y el fútbol de cartas (y sus iconos). Los ids pueden
  quedarse en el tipo `GameId` y en las reglas de Firestore (quitarlos obligaría a redesplegar
  las reglas sin ganar nada). El diseño general se actualiza para marcarlos como descartados.

## Llamadas de Claude (Iñigo puede corregirlas)
- Física propia en lugar de Matter.
- Suelos de cada circuito y el nombre Rovaniemi.
- En el móvil se acelera solo mientras no frenas.
- 30 s de margen para el segundo; empate exacto = empate.
- Minimapa en la esquina superior derecha.
- «Al azar» sorteado con el id de la partida; la revancha vuelve a sortear.
- Avatar pequeño encima del coche y colores amarillo/rojo como en los otros juegos.

## Lo que queda al constructor
- Valores de la física (velocidades, agarres, impulso máximo de los choques), anchura de
  pista, zoom y adelanto de la cámara: se ajustan probando.
- Trazados concretos de cada circuito, anchura de la franja de fuera de pista, qué tanto frena
  y dónde hacen falta obstáculos contra atajos.
- Formato de los mensajes de red, frecuencia de envío, interpolación del rival y su validación
  (como `protocol.ts` del fútbol); qué piezas de `src/games/court/` se reaprovechan (pad
  táctil, avatares, HUD de conexión).
- Pruebas: unitarias de física, circuitos (cerrados, sin huecos en muros), vueltas (incluido
  que atajar por fuera no compense), clasificación, protocolo; e2e con emuladores como la del baloncesto (carrera corta
  con un parámetro de prueba de 1 vuelta, por WebRTC y por relé, móvil), y la vista previa en
  el reto.
