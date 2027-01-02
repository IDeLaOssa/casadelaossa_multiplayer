# Fútbol 3D: diseño

Juego nuevo de la web (`futbol3d`), en tercera persona. El fútbol sala actual se queda como está.
Prioridad del encargo: **primero que jugar sea divertido; después, los gráficos**.

## Qué debe sentir quien juega

1. **Chutar apetece.** Cargar, soltar, ver el balón volar y al portero estirarse.
2. **Siempre hay algo que decidir:** tirar, pasar, regatear o conducir. Por eso no es un 1v1 puro.
3. **Responde al instante**, también online y también con un dedo en el móvil.

Fracasa si: se pasa el rato buscando el balón, el móvil necesita tres dedos, o se marca siempre de la misma forma.

## El partido

- **2 contra 2 más porteros.** En cada equipo: una persona, un compañero que lleva la máquina y un portero de la máquina. Siempre llevas a tu jugador; no se cambia.
- 3 minutos. Si hay empate, gol de oro. Tras un gol, pausa de celebración y saca quien encaja.
- Campo de 100 × 60 con vallas: el balón nunca sale. Rebotar en la valla es una jugada válida.
- Contra la máquina («Entrenar») se juega el mismo partido, con rival fácil, normal o difícil. Online, un reto normal con ELO.

## Acciones: tres botones

| | Con balón | Sin balón |
|---|---|---|
| **Tirar** (mantener) | Carga; al soltar, tira. Más carga = más fuerza y altura | Prepara el remate: si llega el balón, sale de primeras |
| **Pasar** | Al compañero si está hacia donde miras; si no, al hueco | Se la pides al compañero |
| **Regate** | Acelerón corto que deja atrás un robo | Entrada para robar |

- Regate contra robo: si te entran mientras regateas, el que entra queda descolocado 0,6 s. Es el duelo central: quien se precipita pierde.
- El remate de primeras sale con un 15 % más de fuerza: premia moverse sin balón.
- Ayuda al apuntar: un tiro que va cerca de la portería se corrige un poco hacia dentro (más en táctil). Nunca apunta solo al hueco libre.

## Cámara y mandos

- Detrás y por encima del hombro. **Se coloca sola**: con balón mira hacia la portería rival, sin balón hacia el balón. En el móvil bastan dos pulgares.
- Ordenador: WASD o flechas; ratón para girar la vista (captura el puntero al hacer clic); clic o Espacio tirar, clic derecho o E pasar, Shift regate/robo. Si no se mueve el ratón 1,5 s, la cámara vuelve a colocarse sola.
- Móvil: joystick a la izquierda y tres botones a la derecha. Se tira hacia donde va el joystick; arrastrando el botón de tirar se apunta.
- Flecha en el borde si el balón no se ve. Anillo bajo mi jugador. Sombra del balón en el suelo.

## Online

El fútbol sala reparte la autoridad entre los dos navegadores. Aquí hay seis muñecos y balón por el aire, y eso se complica mucho. Se usa **simulación doble con rebobinado**:

- Los dos navegadores ejecutan la misma simulación a 60 pasos por segundo. Por la red solo viajan los mandos de cada persona.
- Cada uno adelanta con los últimos mandos conocidos del rival. Cuando llegan los de verdad, vuelve a ese paso y repite. Nadie tiene ventaja por ser anfitrión.
- El anfitrión manda de vez en cuando el estado confirmado; si el invitado difiere, lo adopta. Corrige diferencias de redondeo entre navegadores y sirve para recargar.
- Ya medido en el prototipo de Roblox con el mismo método: sin disputa no hay saltos ni con 200 ms; en las disputas, uno o dos, que el dibujo suaviza.

## Alternativas descartadas

- **Poner vista 3D al fútbol sala actual.** Lo más rápido, pero su física es plana (sin balones por alto) y el 1v1 no da para pasar.
- **3 contra 3.** Más máquina que persona en el campo y más lío en un móvil. Se puede ampliar si el 2v2 gusta.
- **Un motor de física.** Pesa, no es repetible entre navegadores y el tacto se ajusta peor.

## Gráficos (segunda ronda)

Primera versión: muñecos de bloques, estadio sencillo. Después: la cabeza, el peinado, la camiseta y el dorsal del avatar de cada uno; césped, luces, red que se mueve y celebraciones. Siempre a 60 fps en un móvil normal: mallas repetidas con instancias, resolución limitada y sombras ligeras.

## Fuera de alcance

Faltas, fueras, saques de banda, efecto en el balón, cambio de jugador, más de dos personas.
