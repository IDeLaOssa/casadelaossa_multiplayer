# Fase 5: volante, coches por circuito, app instalable, cara a cara y emojis

## Por qué

Los ~10 amigos juegan sobre todo en iPhone. Esta tanda reúne lo que Iñigo eligió en la lluvia de ideas del 20-12:
- manejar el coche como con un volante;
- un coche distinto según el circuito;
- poder instalar la web como app;
- ver el pique entre los dos («Ana 7–3 Bea») donde importa;
- reaccionar con emojis durante la partida.

Los avisos al móvil y las mejoras del ajedrez (modos de tiempo y análisis) van en tandas posteriores, en ese orden. Iñigo delegó los detalles («elige según lo que creas tú»): lo marcado como *decisión* es nuestro.

Ya existen y no se rehacen:
- la pestaña «Global» de la clasificación, media de los ELO con al menos 5 partidas; era la idea del pentatlón;
- el «Cara a cara» del perfil.

## Objetivos

1. **Volante en las carreras**, con tres modos a elegir y recordados en el dispositivo (`localStorage`):
   - **Volante en pantalla** (por defecto en táctil). Sustituye a los botones ◀ ▶, a la izquierda.
     - Se gira arrastrando el dedo alrededor del centro.
     - Ángulo de −90° a +90°, que da un `steer` proporcional de −1 a +1.
     - Al soltar vuelve solo al centro en unos 150 ms (sin animación con `prefersReducedMotion`).
     - El dibujo es un volante que rota con el dedo.
   - **Inclinar.** Móvil en vertical, girado como un volante sobre el eje perpendicular a la pantalla.
     - Se usa `DeviceOrientationEvent`/`DeviceMotionEvent` (gravedad en el plano de la pantalla, `atan2`).
     - Zona muerta de ±4°; el giro máximo se alcanza a 35°.
     - Suavizado ligero, con filtro de paso bajo de unos 80 ms.
     - En iOS, `requestPermission()` se pide con un toque. Si se deniega o no hay sensor, se vuelve a «Volante en pantalla» con un aviso de una línea.
     - El control no se calibra: el «recto» es el móvil vertical.
   - **Flechas**: los botones de ahora.
   - «Frenar» y «Derrapar» no cambian en ningún modo. El acelerador automático táctil sigue igual.
   - Selector: un botón pequeño junto al pad («🎮 Volante ▾» o similar) que cicla o abre los tres modos. Usable también en el banco de pruebas `dev/racing.html`.
   - El teclado sigue igual en escritorio.
2. **Coche según el circuito.** Solo cambia el dibujo: física, tamaños de colisión y red no cambian.
   - Indianápolis y Mónaco (asfalto): **monoplaza tipo F1**, con alerón delantero y trasero, ruedas descubiertas y casco con el avatar.
   - Amorebieta (tierra): **coche de rally**, con techo, aleta, faldillas y número en la puerta. El polvo sale más marrón.
   - Rovaniemi (nieve): **rally de invierno**, con focos en el capó y ruedas de clavos. Las marcas en la nieve son más marcadas (alfa o grosor algo mayor).
   - El color de cada jugador se mantiene. La insignia con el avatar sigue encima.
   - Las tarjetas de circuito del flujo de reto y del VS muestran el coche de ese circuito.
   - *Decisión:* el tipo de coche sale de un campo del circuito (`car: 'f1' | 'rally' | 'rally-snow'`), no de comprobaciones por nombre.
3. **Instalar como app (PWA ligera).**
   - `manifest.webmanifest`: nombre «Casa de la Ossa», `short_name` «La Ossa», `display: standalone`, `start_url` y `scope` bajo `/casadelaossa_multiplayer/`, colores de la web e iconos 192 y 512.
   - `apple-touch-icon` 180, `apple-mobile-web-app-capable`/`status-bar-style` y `theme-color`.
   - Sin service worker en esta fase: iOS no lo necesita para instalar. Hará falta para los avisos, en la tanda siguiente.
   - En el menú, una línea discreta solo en iPhone y Safari, y solo si no está ya instalada (`navigator.standalone`): «Instálala: Compartir → Añadir a pantalla de inicio». Se puede cerrar y se recuerda.
   - Riesgo conocido: en la app instalada el inicio de sesión es aparte de Safari y el popup de Google puede fallar. Lo prueba Iñigo en su iPhone; si falla, se trata en otra tanda.
4. **Cara a cara a la vista.**
   - En la pantalla VS, bajo los dos jugadores: «Historial en Carreras: 7–3 (1 empate)», o «Primera vez en Carreras».
   - En el flujo de reto, junto al amigo elegido, el mismo dato del juego elegido.
   - Se reutiliza `headToHead` (`src/ui/catalog.ts`) con un filtro por juego, a partir de las partidas ya cargadas.
   - Sin datos disponibles, no se muestra nada (sin «cargando»).
5. **Emojis durante la partida.**
   - Un botón 😀 en la cabecera de la partida abre 6 reacciones: 😂 😱 🔥 👏 😤 🫡.
   - Al elegir una, aparece 1,5 s junto a mi tarjeta de jugador y, en el rival, junto a la mía.
   - Como mucho 1 cada 2 s por jugador. Más rápido, se ignora en el emisor y también en el receptor.
   - Un interruptor «Silenciar emojis» oculta los del rival. Se recuerda en el dispositivo.
   - Viajan por el canal de la partida como `{ t: 'emo', e: <índice 0–5> }`.
     - `createMatchSession` los separa antes de entregar mensajes al juego, así que los juegos no los ven.
     - La sesión expone `react(i)` / `onReaction(cb)`.
     - No se escriben en Firestore.
     - Si el canal va por el relevo de RTDB, es un mensaje más, pequeño y con tope.
   - Funciona en los cuatro juegos en tiempo real (fútbol sala, baloncesto, air hockey, carreras) sin tocarlos. *Decisión:* el ajedrez no lleva emojis, porque su canal es Firestore (un documento por mensaje) y los emojis no deben escribirse en Firestore.

## No objetivos

- Avisos al móvil, service worker y modo sin conexión.
- Partidas de 4 jugadores.
- Cambiar la física del coche según el circuito.
- Calibrar la inclinación.
- Emojis personalizados o texto libre.

## Anti-objetivos

- Que el volante o la inclinación hagan peor la conducción que las flechas. Tiene que poder ganarse igual; si en pruebas resulta más difícil, se ajustan la sensibilidad y la zona muerta.
- Que un mensaje de emoji llegue a un juego y lo rompa, o que se pueda inundar al rival.
- Que la línea de «instálala» moleste: una vez, se cierra y no vuelve.

## Enfoques considerados

- **Volante:** dibujo DOM o SVG frente a dibujo en Phaser. *Elegido DOM/SVG* dentro del pad que ya existe (`src/games/racing/touch.ts`). El pad ya es DOM, recibe los toques y no depende del lienzo.
- **Inclinación:** `deviceorientation` (gamma y beta) frente a la gravedad de `devicemotion`. *Elegida* la gravedad, `accelerationIncludingGravity`, con el ángulo `atan2(x, y)`. Es estable en vertical, donde gamma/beta tienen saltos cerca de los polos. Si `devicemotion` no está, se usa `deviceorientation`.
- **Emojis:** un mensaje del protocolo de cada juego frente a una capa en la sesión. *Elegida la capa en la sesión*: un solo sitio, los juegos no se tocan.
- **App:** PWA completa con service worker frente a solo manifiesto e iconos. *Elegido solo manifiesto* por ahora; el service worker llega con los avisos.

## Restricciones

- Firebase gratis (Spark) y GitHub Pages. No cambian las reglas de Firestore ni el protocolo de los juegos; los emojis van por el canal de la sesión.
- Textos en español. Tests con nombres y correos ficticios.
- Las e2e existentes siguen en verde (con la inestabilidad conocida del fútbol a ~14 fps).
- iPhone primero: táctil, `touch-action: none` en los controles y nada que tape el HUD ni el minimapa.

## Lo que queda al constructor

Los dibujos exactos de los coches, siempre en la caja de colisión actual. El aspecto del volante y del selector de modo. Los iconos de la app, generados a partir del logo o la marca de la web, sin la foto del grupo. Dónde exactamente va el botón de emojis en la cabecera.
