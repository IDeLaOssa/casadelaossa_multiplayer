# Grupo en ordenador: equipo en el campo

Aprobado por Iñigo el 2026-12-27: diseño «Equipo en el campo» con cinco mejoras. Solo cambia la pantalla Grupo (`src/ui/screens/menu.ts`).

## Restricciones
- Sin cambios en `firestore.rules`, `database.rules.json`, ELO ni documentos. Solo lecturas.
- Tipos, colores y estilo del álbum (`src/ui/album.css`): esquinas rectas, tinta `--al-ink`, amarillo `--al-yellow`, personajes con `avatarCanvas`. Sin fuentes ni librerías nuevas. Sin emojis como iconos: SVG propio con el trazo de los juegos.
- Textos en español, claros y cortos. No se usa «online/offline» de cara al usuario.
- Respeta `prefers-reduced-motion`. Nada se mueve en bucle.
- Accesible con teclado y lector; objetivos táctiles de 44 px o más; contraste AA en los carteles.
- Sin desbordes horizontales a 320, 390, 768, 901, 1024, 1280×720, 1366×768, 1440×900, 1919×1002 y 2560×1300.

## 1. Escritorio (≥ 901 px): el campo
- Franja a todo el ancho bajo la cabecera: grada, valla y césped (SVG propio), con el cartel de estado arriba en el centro.
- Fila de atrás: quien no está, apagado, con placa «Nombre · No está». Al frente: yo en el centro y más grande (placa con mi ELO) y quien está libre, a color, con placa amarilla «Nombre · Retar».
- El frente va en una fila mientras quepan a unos 190 px por persona (a 1919 px caben 8); si no, en dos, usando todo el alto y el ancho. Yo, siempre en el centro y con un tope de 290 px de alto; las parejas, en los laterales (primero la derecha). Nadie tapa una cara ni una placa, con entre 1 y 16 personas y cualquier reparto.
- Altura del campo según la ventana: a 1366×768 y 1280×720 se ven también los cinco juegos sin desplazar.
- Debajo: cinco juegos con su escenario recortado (enlazan a Jugar con el juego elegido); después «Últimos partidos», «Clasificación» (las primeras posiciones y mi fila si no entro) y la foto. Todo el ancho hasta 1920 px; por encima, contenido centrado y campo a sangre. El rótulo de noticias desaparece en escritorio: lo sustituye «Últimos partidos».
- El aviso del torneo abierto sigue visible, entre el campo y los juegos.
- Cartel: nadie más → «Ahora no hay nadie más. Entrena mientras llega alguien» (enlace a Jugar); una o varias personas libres → «Jon está libre. Toca para retar» / «Eleder y Jon están libres…» / con más de tres, «5 personas libres. Toca para retar»; con partida mía a medias → «Termina tu partida para poder retar»; solo gente jugando → «Jon y Unai están jugando».
- Sin fotos o sin partidos recientes, la columna no deja un hueco: las otras ocupan el sitio, y «Últimos partidos» dice qué hacer si está vacío.

## 2. Mejoras
1. **Partidas en marcha.** Quien juega está en el campo por parejas, en un lateral, con el icono de su juego entre los dos y el cartel «Jugando». La pareja y el juego salen de las partidas `active` (consulta nueva por `status`, en vivo) cruzadas con la presencia `playing` de ambos; una partida colgada con alguien ausente no cuenta. Si no se encuentra la partida, la persona sale sola con «Jugando».
2. **Entradas y salidas.** Al conectarse, la persona va corriendo de la fila de atrás al frente (≤ 700 ms, un pequeño salto al llegar); al irse, vuelve. Al cargar la página nada se mueve. Sin movimiento, cambio directo. El foco no se pierde al repintar.
3. **Ficha al tocar.** Tocar a alguien abre una ficha junto al personaje: nombre, ELO, «Le ganas 7 a 3» / «Te gana…» / «Vais igualados a 4» / «Aún no habéis jugado» (tablas entre paréntesis), su mejor juego (mayor ELO con partidas jugadas), «Retar» si está libre y yo también, y «Ver su cromo». Si no está o está jugando, dice por qué no se le puede retar. Se cierra con Escape, tocando fuera o con su botón; devuelve el foco. Tocarme lleva a mi cromo.
4. **Quien manda.** Brazalete de capitán «C» para el n.º 1 global; copa a los pies de quien ganó el último torneo; llama con el número para rachas de 3 o más (partidas de los últimos 7 días). Con texto para lector de pantalla.
5. **Hora del estadio.** Hora local: día 8–18, atardecer 18–21, noche 21–7, amanecer 7–8. Cambia cielo, grada, césped y focos; se revisa cada minuto. Los carteles y personajes mantienen el contraste.

## 3. Móvil (< 901 px)
- Sigue la página de cromos y su orden. Los huecos grises pasan a cromos con el personaje apagado y «No está».
- Tocar un cromo abre la misma ficha, como hoja inferior por encima de la barra de secciones.
- Sin el campo. Brazalete, copa y racha también en el cromo.
