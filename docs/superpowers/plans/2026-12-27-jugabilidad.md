# Jugabilidad de los juegos: plan

**Goal:** que los juegos ocupen toda la pantalla, con los mandos encima del campo, y que cada uno gane profundidad sin romper el juego online.

**Pedido por Iñigo (2026-12-27):** mejoras propuestas aceptadas; controles superpuestos al campo para ganar espacio. Sin sonidos (descartados). Sin personajes 3D.

**Spec base:** `docs/superpowers/specs/2026-12-15-minijuegos-design.md` (§5, §9). Este plan manda si difiere.

## Global Constraints

- TypeScript estricto, sin dependencias nuevas. Textos de interfaz y comentarios en español. Nada de Firebase ni de `src/ui/` dentro de `src/games/`.
- No se tocan `firestore.rules`, `database.rules.json`, `src/core/matches*`, el cálculo del ELO ni las e2e salvo que la tarea lo diga.
- Red: se respeta «quien toca decide» (cada navegador es autoritativo de su jugador; el tiro o balón lo decide quien lo tiene). Todo campo nuevo del protocolo es OPCIONAL al leer: si falta se usa el valor neutro; si viene mal formado se rechaza el mensaje como hasta ahora. Los números se validan y acotan.
- Física determinista: nada de `Math.random` ni de reloj del sistema dentro de `step`/`physics`.
- Los valores de juego van en el `config.ts` de cada juego.
- Vibración: `navigator.vibrate?.()` protegida; nunca imprescindible. Con `prefers-reduced-motion` no hay sacudida, pausa ni partículas.
- La micropausa y la sacudida son SOLO de dibujo: la simulación y la red no se paran.
- Botones táctiles ≥ 56 px, separados ≥ 8 px, dentro de `env(safe-area-inset-*)`. `touch-action: none` en mandos y campo.
- Sin desbordes a 320×568, 390×664, 664×390 y 1280×800: la partida nunca necesita desplazarse.
- Teclado y ratón siguen funcionando como hoy.
- Tests con Vitest (TDD para la lógica). `npx tsc --noEmit` y los tests del área en verde antes de cada commit. Ningún test se salta, se borra o se afloja para pasar: solo se cambia si la tarea cambia ese comportamiento a propósito, y se dice en el informe.
- Commits en español, terminados con estas dos líneas:
  `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01N6BV7sQBZnjskfb5W1oJz4`

---

### Task 1: Pantalla de partida completa y mandos superpuestos

**Files:** modificar `src/core/contracts.ts` (solo el campo nuevo), `src/ui/screens/match.ts`, `src/ui/styles.css`, `src/games/court/{court.css,touch.ts}`, `src/games/{futsal,basketball,airhockey,racing}/*.css` e `index.ts` de los cuatro, `src/games/racing/touch.ts` si hace falta, `src/games/futsal/render.ts` y `src/games/basketball/render.ts` (cámara); crear `src/games/court/camera.ts`, `src/ui/components/match-menu.ts`; tests en `tests/ui/match.test.ts`, `tests/ui/components/match-menu.test.ts`, `tests/games/court/camera.test.ts`.

1. `GameModule` gana `immersive?: boolean`. Lo ponen a `true` fútbol sala, baloncesto, air hockey y carreras. El ajedrez no.
2. Con un juego `immersive` montado, `main.screen-match` lleva la clase `is-immersive`: ocupa `position: fixed; inset: 0; height: 100dvh`, por encima de la cabecera de la app, sin relleno, fondo `var(--panel)` o el del juego, sin desplazamiento de página. La cabecera de la app y la barra de secciones no se ven. Al salir de la partida todo vuelve a su sitio. `.match-stage` ocupa todo.
3. Menú de partida (`match-menu.ts`): un botón redondo de 44 px arriba a la derecha (respetando safe area), `aria-label="Menú de la partida"`, `aria-expanded`; abre un panel con el nombre del juego y «Abandonar» (el botón `.btn-leave` actual, misma confirmación). Se cierra al tocar fuera o con Escape. El botón 😀 de reacciones (`mountReactionsBar`) va a la izquierda del de menú y su selector se abre hacia abajo sin salirse de la pantalla. En juegos no `immersive` nada cambia.
4. Las tarjetas de jugador y el «VS» no se muestran en modo inmersivo. Las burbujas de reacciones se anclan a dos puntos invisibles bajo el marcador (yo a la izquierda, rival a la derecha) y se ven.
5. Los avisos (`.match-notice`, `.match-confirm`) flotan centrados arriba, bajo el marcador, sin mover el campo.
6. Marcador de cada juego: flota arriba y centrado sobre el campo, compacto (alto ≤ 48 px en móvil), fondo oscuro translúcido, con nombres recortados con puntos suspensivos, goles o puntos y reloj; el ping, pequeño debajo. No choca con los botones de la derecha a 320 px. En carreras, el HUD y el minimapa quedan debajo de esos botones o al otro lado.
7. El lienzo de fútbol sala, baloncesto y carreras ocupa toda la pantalla (`Phaser.Scale.RESIZE` o equivalente ya usado en carreras). Fútbol y baloncesto usan una cámara (`court/camera.ts`):
   - Función pura `courtCamera({ view:{w,h}, field:{w,h}, focus:{x,y}, prev, dtMs, insets:{top,right,bottom,left}, minSpan })` → `{x,y,zoom}`. `zoom = max(zoomQueCabeEntero, min(w,h útiles)/minSpan)`; si el campo entero cabe con ese zoom, se centra y no se mueve.
   - `focus`: punto entre mi jugador (70 %) y el balón (30 %), y siempre con mi jugador visible a ≥ 60 px de los bordes útiles.
   - Seguimiento suave: constante de tiempo 180 ms; en saltos > 400 u (saques) va directa. La cámara no enseña más de 60 u fuera del campo, salvo en el lado de los mandos, donde puede enseñar hasta la altura de `insets.bottom` para que el juego no quede bajo los pulgares.
   - `minSpan` 520 u en táctil vertical; en escritorio y en horizontal se ve el campo entero.
   - Si el balón queda fuera de la vista, una flecha en el borde lo señala.
   - El fondo fuera del campo continúa el color del suelo (sin franjas negras).
   - El apuntado con ratón del fútbol usa la inversa de la cámara.
8. Mandos táctiles superpuestos (`court/touch.ts`, `court.css`, y el pad de carreras en sus modos): `position: absolute` sobre el campo, abajo. Joystick flotante en la mitad izquierda (la zona ocupa el 45 % del ancho y el 55 % inferior del alto); botones abajo a la derecha en arco: principal 80 px, los otros 64 px. Opacidad en reposo 0.55, pulsados 0.95. Lo que no es mando deja pasar los toques al campo. En horizontal, igual (se quitan las franjas laterales). En carreras, joystick a la izquierda, Frenar y Derrapar a la derecha, y el selector de mando dentro del panel del menú o junto a él, nunca bajo un pulgar.
9. Air hockey: la mesa ocupa lo máximo que quepa (sin mandos: se juega con el dedo encima), centrada, con el marcador sobre el borde o la línea central si no hay sitio arriba. No se recorta.
10. La línea de ayuda de controles se enseña como rótulo translúcido los primeros 5 s y desaparece.
11. Las e2e que miden sitio o tocan mandos se actualizan solo en selectores o geometría si este cambio lo exige.

**Pruebas mínimas:** cámara (cabe entero → centrada; sigue; límites; salto; insets; jugador siempre visible), menú (abrir, cerrar, abandonar pide confirmación), `is-immersive` se pone y se quita, el ajedrez no la lleva.

### Task 2: Fútbol sala

**Files:** `src/games/futsal/*`, `src/games/court/touch.ts`, nuevo `src/games/court/juice.ts` (lo reutilizan otros juegos); tests en `tests/games/futsal/` y `tests/games/court/`.

1. **Apuntar en el móvil:** el botón Chutar es también un mini-joystick: mantener carga; arrastrar (> 14 px) mientras se mantiene fija la dirección de tiro hasta ±`AIM_TOUCH_MAX_DEG` = 35° respecto al encare; soltar chuta. `TouchPad` expone la dirección (`aimDir(): {x,y}|null`) y el juego la convierte al mundo. Se dibuja la guía de tiro al cargar. Sin arrastrar, chuta recto como hoy. El ratón sigue con 20°.
2. **Efecto:** si al soltar el tiro el jugador se mueve de lado respecto a la dirección de tiro, el balón sale con `spin` ∈ [−1, 1] (componente lateral de la velocidad / PLAYER_SPEED). El balón suelto curva: aceleración perpendicular a su velocidad `CURVE_ACCEL` = 420 u/s² × spin, y `spin` decae con vida media 350 ms y se anula al rebotar o al tocarlo alguien. `drift` y el portero usan la misma física (el portero predice en recta: por eso el efecto le engaña). El `spin` viaja con el balón, opcional, acotado a [−1, 1].
3. **Sensación** (`juice.ts`, solo dibujo, funciones puras + estado mínimo): sacudida de cámara (gol 10 px 260 ms; poste 5 px 140 ms), micropausa del dibujo (gol 90 ms; robo 50 ms), partículas (≤ 24 por suceso, dibujadas con Graphics, sin assets) en gol, robo y poste, y vibración (gol 40 ms, robo 20 ms).
4. **Entrenamiento** (`practice`, ver Task 7): no aquí.

**Pruebas mínimas:** ángulo táctil acotado y convertido para ambos lados; spin curva hacia el lado correcto, decae, se anula al rebotar; protocolo con y sin `spin`, fuera de rango rechazado; `drift` idéntico con spin 0 al de antes; juice sin efecto con movimiento reducido.

### Task 3: Baloncesto

**Files:** `src/games/basketball/*`, usa `court/juice.ts`; tests en `tests/games/basketball/`.

1. **Bandeja y mate:** soltar el tiro a menos de `LAYUP_DIST` = 130 u del aro y moviéndose hacia él a > 120 u/s es una bandeja: no hay medidor, basta un toque; entra siempre salvo si el rival está a < `CONTEST_R` y entre el tirador y el aro, en cuyo caso entra según `seed` con probabilidad 0.55; vuelo de 380 ms. A menos de `DUNK_DIST` = 70 u y sin rival a < 60 u, es mate: entra siempre, 300 ms, con animación propia (salto) y sacudida. Ambas valen 2 y se pueden taponar solo durante la primera mitad del vuelo (mate: no). Para permitirlo, al pulsar tirar en esa situación se lanza en el acto sin pasar por `shooting`.
2. **Finta:** pulsar tirar y soltar antes de `FAKE_MS` = 120 ms (fuera de la zona de bandeja) no lanza: es una finta (estado `fake` 220 ms, gesto de tiro, puede volver a moverse después; recarga 900 ms). Si el rival intenta tapón o robo durante la finta a su alcance, queda descolocado `STUN_MS`, con la misma vía de red que el crossover contra robo.
3. **Tiro en suspensión por tiempo (mecánica tipo NBA 2K, con dibujo propio)** — sustituye al medidor de aguja que va y viene:
   - Mantener Tirar: el jugador sube y arma el tiro; el medidor se llena UNA vez, de 0 a `SHOT_FULL_MS` = 950 ms. Soltar decide. Si no se suelta, sale solo a los 950 ms («Muy tarde»).
   - Punto ideal `SHOT_IDEAL_MS` = 620 ms. Semiventana verde en ms según la distancia al aro: < 250 u, 70; < `THREE_R`, 50; triple hasta 480 u, 38; más lejos, 26. Se multiplica por (1 − 0,6 × defensa) y por 0,8 si al empezar a tirar se movía a > 60 u/s.
   - `defensa` ∈ [0, 1]: 1 con el rival a ≤ 50 u, 0 a ≥ 110 u, lineal, solo si está a ±60° de la línea al aro. Se calcula al soltar.
   - Resultado: en verde entra SIEMPRE, aunque esté defendido. Fuera del verde por ≤ 70 ms (un poco pronto o tarde), entra con probabilidad 0,45 × (1 − 0,7 × defensa); más allá, 0,08. Lo decide la `seed` del tiro, igual en los dos lados.
   - Medidor: barra curva junto al jugador (al lado contrario del aro), ≥ 64 px de alto en pantalla, con la ventana verde marcada y el relleno subiendo. La ventana se encoge a la vista si te defienden. Solo lo ve quien tira.
   - Al soltar, rótulo breve (900 ms) sobre el jugador: «Muy pronto», «Un poco pronto», «¡Perfecto!», «Un poco tarde» o «Muy tarde», y debajo «Libre», «Punteado» (defensa ≥ 0,25) o «Muy defendido» (≥ 0,65). En «¡Perfecto!», medidor en verde, destello y estela verde del balón.
   - Animación: agacharse, subir con el balón sobre la cabeza y extender el brazo al soltar; el rival ve el salto. El tapón sigue valiendo durante la carga y los primeros `BLOCK_WINDOW_MS`.
   - El tiro lleva por la red, opcionales, `timing: 'veryEarly'|'early'|'green'|'late'|'veryLate'` y `contest` (0–1).
   - Se retiran `METER_MS`, `GREEN_CENTER`, `meterValue`, `greenHalfWidth` y sus tests, sustituidos por los de este modelo. Si `e2e/basketball.e2e.mjs` calcula cuándo soltar con el medidor antiguo, se adapta al punto ideal de 620 ms.
4. **Sensación:** canasta (sacudida 6 px, partículas, vibración 30 ms), tapón y robo (micropausa 50 ms), mate (10 px, 45 ms).
5. El tipo de tiro viaja con el tiro como campo opcional `kind: 'jump'|'layup'|'dunk'` (por defecto `jump`).

**Pruebas mínimas:** umbrales de bandeja y mate, defendida determinista por seed, ventana de tapón, finta no lanza y descoloca, ventanas del tiro en suspensión por distancia, defensa y movimiento, los cinco resultados, verde siempre entra, salida automática a 950 ms, misma decisión en los dos lados, protocolo con y sin `kind`/`fake`/`timing`/`contest`.

### Task 4: Carreras

**Files:** `src/games/racing/*`, usa `court/juice.ts` si encaja; tests en `tests/games/racing/`.

1. **Turbo por derrape:** mantener el derrape con ángulo de deslizamiento > 12° y velocidad > 220 u/s acumula carga (llena en 1,4 s). Al soltar el freno de mano con carga ≥ 0,35: turbo de 0,5 a 1,1 s según la carga, con `BOOST_ACCEL` = +260 u/s² y velocidad máxima ×1,15 en asfalto o superficie de la pista. Chocar o salirse la pierde. Se ve: chispas de color según la carga (gris, amarilla, naranja) y llama al usarlo; anillo de carga junto al coche.
2. **Rebufo:** detrás del rival (distancia 40–190 u, dentro de ±14° de su dirección, ambos > 300 u/s) durante ≥ 0,4 s: velocidad máxima ×1,06 y +90 u/s². Líneas de viento. Se calcula en cada navegador con el rival interpolado.
3. **Fantasma de tu mejor vuelta:** se guarda en `localStorage` por circuito (clave `rc-ghost-<circuito>-v1`, ≤ 60 KB, muestras cada 100 ms de x, y, ángulo, más el tiempo). En la carrera se dibuja semitransparente (alfa 0,28) desde que cruzas meta en cada vuelta. Se puede apagar en el selector de mandos/menú del juego (se recuerda). Solo vueltas válidas. Datos corruptos → se ignoran.
4. **Récord:** el HUD enseña la diferencia con tu mejor vuelta al pasar por meta; al batirla, «¡Mejor vuelta!».
5. **Cámara:** el adelanto existente se mantiene; con pantalla vertical completa se usa el centro del área libre de mandos (el coche a un 42 % del alto) y las curvas próximas se adelantan mirando el punto de la línea central a 0,6 s de recorrido (30 % de peso).
6. **Sensación:** choque (sacudida 5 px, vibración 25 ms), turbo (ligero zoom).
7. El estado visual del rival (derrape cargado, turbo) viaja como campos opcionales; su física ya viene en su posición.

**Pruebas mínimas:** carga y turbo (umbral, duración, pérdida), rebufo dentro y fuera del cono, velocidad máxima con y sin extras, guardar/leer/corromper fantasma y límite de tamaño, protocolo con y sin campos nuevos, cámara.

### Task 5: Air hockey

**Files:** `src/games/airhockey/*`, usa `court/juice.ts`; tests en `tests/games/airhockey/`.

1. **Peloteo largo:** cada 6 golpes de mazo seguidos sin gol sube un nivel (máx. 4): la velocidad máxima del disco crece +8 % por nivel y la mínima tras un golpe pasa a 380 u/s + 60 por nivel. Se reinicia con el gol. El contador viaja con el disco en el traspaso (campo opcional `rally`, entero 0–999): los dos lados calculan el mismo nivel.
2. Se ve: estela del disco más larga e intensa por nivel y rótulo breve «¡Más rápido!» al subir.
3. **Mazo táctil:** el mazo se dibuja 34 px por encima del dedo en táctil, para no taparlo, sin pasar de su mitad.
4. **Sensación:** golpe fuerte (partículas, vibración 12 ms), gol (sacudida 10 px, 90 ms, vibración 40 ms), rebote en banda (destello).
5. La física anti-túnel sigue valiendo a la velocidad máxima nueva (ajustar subpasos si hace falta).

**Pruebas mínimas:** niveles, reinicio, límite, traspaso con y sin `rally`, sin túnel a velocidad máxima de nivel 4, desplazamiento táctil dentro de su mitad.

### Task 6: Ajedrez

**Files:** `src/games/chess/*`, `src/ui/styles.css` (solo reglas de la pantalla de partida con ajedrez); tests en `tests/games/chess/`.

1. **Todo cabe:** en 1280×800, 390×664, 320×568 y 664×390 se ven el tablero entero, los dos relojes y los botones sin desplazar. El tablero mide `min(ancho disponible, alto disponible)` con unidades `dvh`. En móvil vertical se ocultan las tarjetas de jugador grandes (el nombre ya está junto al reloj) y la lista de jugadas pasa a una tira de una línea con las últimas; en horizontal, tablero a la izquierda y panel a la derecha.
2. **Jugada preparada:** durante el turno del rival puedes elegir origen y destino (clic o arrastre); se marcan las dos casillas en un color propio. Al llegar su jugada, si la tuya es legal se juega sola al momento; si no, se descarta. Tocar otra casilla vacía o el mismo origen la cancela. Una sola. Coronación preparada: dama. Nunca se manda al rival antes de su turno.
3. Se resaltan la última jugada y el rey en jaque si aún no se hace.

**Pruebas mínimas:** preparar, ejecutar si es legal, descartar si no, cancelar, coronación, no se envía nada antes de tiempo, fin de partida con jugada preparada.

### Task 7: Entrenamiento sin ELO

**Files:** `src/core/contracts.ts` (campo `practice?`), `src/ui/router.ts`, `src/ui/app.ts`, nuevo `src/ui/screens/practice.ts`, `src/ui/screens/games.ts`, `src/ui/album.css`; `src/games/{futsal,basketball,racing,airhockey}/practice.ts` e `index.ts`; tests.

1. `GameModule.practice?(container, session: PracticeSession): GameInstance`, con `PracticeSession = { me: PlayerInfo; input: InputSource; options: Record<string,string>; exit(): void }`. Sin red, sin partida en Firestore, sin ELO y sin marcar «jugando».
2. Ruta `#/entrenar/{game}` (y opción de circuito en carreras). En «Jugar», bajo el botón de retar, un botón secundario «Entrenar» en los cuatro juegos; el ajedrez no lo tiene. Funciona aunque no haya nadie conectado.
3. Usa la misma pantalla inmersiva y los mismos mandos y dibujo que la partida real. El menú enseña «Salir del entrenamiento» y «Empezar de nuevo».
4. Contenido: fútbol sala, solo contra el portero, balón que vuelve a tus pies a los 1,5 s de marcar o perderlo, contador de goles; baloncesto, tiros libres por la pista, con racha y mejor racha; carreras, vuelta libre con fantasma y tiempos; air hockey, contra un mazo automático sencillo (sigue el disco con velocidad limitada a 520 u/s).
5. Si llega un reto mientras entrenas, el aviso se ve por encima y aceptarlo sale del entrenamiento.

**Pruebas mínimas:** ruta, botón presente en cuatro y ausente en ajedrez, no se llama a nada de `matches`/`setPlaying`, salir destruye el juego, un tick de cada `practice`.

### Task 8: Recursos con Blender

**Files:** nuevo `tools/blender/*.py`, imágenes WebP en `src/games/*/assets/`, cambios de dibujo en `racing`, `basketball`, `futsal`, `airhockey`. (La lleva el controlador: hay que mirar las imágenes.)
