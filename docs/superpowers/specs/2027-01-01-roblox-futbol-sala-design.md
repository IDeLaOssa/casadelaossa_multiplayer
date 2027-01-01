# Prototipo de fútbol sala para Roblox

Estado: propuesta, pendiente del visto bueno de Iñigo.

## Qué queremos saber
**¿Una persona que no nos conoce juega un partido y pide otro sin que nadie se lo diga?** Todo lo que no ayude a responder eso queda fuera.

## El juego en una frase
Fútbol sala de 3 contra 3 en tercera persona: entras y en menos de 10 segundos estás jugando, los bots cubren los huecos y el partido dura 3 minutos.

![Ordenador](img/roblox-futsal-pc.webp)
![Móvil](img/roblox-futsal-movil.webp)
![Campo](img/roblox-futsal-campo.webp)

Maquetas hechas fuera de Roblox: sirven para decidir cámara, tamaños y mandos, no son capturas del juego.

## Partido
- Dos equipos de 3 jugadores de campo y un portero automático cada uno (como en la web).
- 3 minutos. Con empate, gol de oro de 60 segundos; si nadie marca, empate.
- El balón no sale nunca: rebota en vallas bajas y en una pared invisible por encima. Sin saques de banda, faltas ni fueras de juego.
- Tras el gol, 2 segundos de celebración y saque de centro.
- Al terminar: resultado, quién ha marcado y cuenta atrás de 8 segundos hasta el siguiente. Se sigue jugando si no se hace nada; se mezclan los equipos.

## Entrar y salir
- Un servidor es un campo con 6 plazas. Sin sala de espera ni menús.
- Quien entra sustituye a un bot en el siguiente saque o a los 10 segundos, en el equipo con menos personas. Quien se va deja un bot en su sitio.
- Los amigos que entran juntos van al mismo equipo si hay sitio.

## Acciones
| Acción | Ordenador | Mando | Móvil |
|---|---|---|---|
| Moverse | WASD | Palanca izquierda | Joystick izquierdo |
| Mirar y apuntar | Ratón | Palanca derecha | Arrastrar por la derecha, o arrastrar desde «Tirar» |
| Con balón: tirar (mantener carga) | Clic | RT | Tirar |
| Con balón: pasar | E o clic derecho | A | Pasar |
| Con balón: regate | Mayús | B | Regate |
| Sin balón: robar | Clic | RT | Robar |
| Sin balón: pedirla | E | A | Pedir |

- En móvil los botones cambian solos según se tenga el balón o no: nunca más de tres.
- **Pase asistido:** va al compañero más cercano a la dirección en que se mira (cono de 50°), por delante de su carrera. Sin nadie en el cono, balón al hueco.
- **Tiro:** la carga da fuerza y algo de altura. El efecto de la web se deja para después.
- **Regate contra robo:** el duelo de la web. Si te roban mientras regateas, el rival se queda clavado.
- «Pedir» hace que el bot con balón pase cuando pueda y enseña un aviso a los compañeros humanos.

## Cámara
Es lo que más puede estropear el prototipo. En la primera maqueta el cuerpo tapaba balón y portería, y de ahí salen estas reglas:
- Por encima y a un lado del hombro: 21 studs detrás, 17 de alto, 6 a la derecha. El balón se ve siempre.
- Sin balón, sigue al balón con suavidad. Cualquier giro manual manda durante 2 segundos.
- Flecha en el borde de la pantalla si el balón no se ve.
- Nombres solo sobre los compañeros. Anillo amarillo bajo tu jugador.
- Nunca atraviesa vallas ni grada.

## Medidas de partida
La unidad es el stud; un personaje mide unos 5. Salen de la web, adaptadas a tercera persona y a 6 jugadores. Irán en un solo archivo para ajustarlas jugando.

| | Web | Roblox |
|---|---|---|
| Campo | 1000 × 600 | 120 × 72 |
| Portería | 180 | 18 × 8 |
| Velocidad sin balón / con balón | 280 / 240 | 22 / 19 |
| Cruzar el campo | 3,6 s | 5,5 s |
| Tiro mínimo / máximo | 450 / 1100 | 55 / 120 |
| Carga completa | 1 s | 0,8 s |
| Regate: duración / espera | 0,25 s / 2,5 s | igual |
| Robo: duración / espera | 0,2 s / 0,8 s | igual |
| Clavado tras fallar el robo | 0,6 s | igual |
| Sin poder tocar tras tirar o perderla | 0,25 s | igual |

## Bots
- **De campo:** una persona del equipo sin balón presiona, otra cubre; con balón, abren hueco a los lados. Pasan más de lo que tiran, para que el humano sea protagonista. Fallan a propósito: reacción de 250–400 ms y error de puntería.
- **Portero:** el de la web, con salto lateral. Objetivo: para alrededor de la mitad de los tiros claros y casi todos los lejanos.
- Se reconocen: su nombre es «Bot».

## Aspecto
- **Cada persona juega con su propio avatar de Roblox**, con peto del color de su equipo. Es lo que allí se espera y evita hacer un editor. Los cabezones de la maqueta son para los bots y los porteros.
- Cuerpos con el mismo tamaño de colisión para todos: un avatar grande o diminuto no da ventaja.
- Estadio sencillo con los colores de la web. El público, piezas sin movimiento.
- No se usan fotos, nombres ni datos del grupo, ni nombres, escudos o caras de futbolistas o clubes reales.

## Online
- Se usa **Server Authority** de Roblox: el servidor decide y cada cliente adelanta lo suyo. Salió de beta en julio de 2026 y cubre justo física compartida como un balón.
- **Balón con física propia sencilla**, como en la web: posición, velocidad, rebote y fricción calculados por nuestro código dentro de `BindToSimulation` a 60 Hz. Llevarlo es una regla, no un choque físico.
- El estado que se corrige (quién lleva el balón, esperas, carga) va en atributos; lo que se guarde en variables normales se desincroniza.
- Goles, marcador y final solo los decide el servidor.
- Objetivo: jugable con 120 ms de retraso. Robos y choques entre personas darán pequeños saltos; se disimulan con la animación.
- **Plan B** si el balón da tirones: el servidor mueve el balón y quien lo lleva lo ve pegado al pie. Se decide en la fase 1, antes de construir nada encima.

## Cómo se trabaja
- Repositorio nuevo y aparte (`roblox-futsal`), en Luau con Rojo, que convierte archivos en un proyecto de Roblox Studio.
- Las reglas (balón, duelos, bots, reloj) en módulos sin nada de Roblox, para probarlas de forma automática en la nube. La cámara, el tacto y la red solo se comprueban en Studio y en un móvil real.
- **Desde la nube:** código, pruebas, estadio y generar el archivo del juego. **Iñigo:** abrirlo en Studio (Windows o Mac), jugar, decir qué falla y publicarlo con su cuenta.

## Fases, cada una con su puerta
1. **El balón.** Una persona en el campo: correr, llevarla, pasar contra la pared, tirar. Y dos personas con retraso simulado. *Puerta: apetece chutar sin portero, y el balón no da tirones a 120 ms.*
2. **El partido.** Porteros, bots, duelos, marcador, entrar y salir. *Puerta: un partido contra bots es entretenido.*
3. **Móvil.** Botones, cámara y rendimiento. *Puerta: alguien que no lo ha visto marca un gol en su primer partido; 60 fps en un móvil medio, 30 como mínimo.*
4. **Prueba cerrada.** Hasta 10 invitados con la opción de Roblox para probar sin publicar. *Puerta: arreglar lo que se repita.*
5. **Prueba con desconocidos.** Publicado, sin anuncios ni compras.

## Cómo se decide si seguir
Se guardan datos anónimos: partidos por visita, abandonos y desde qué aparato. Con al menos 100 visitas de gente ajena al grupo:

| | Seguir | Cambiar algo y repetir | Parar |
|---|---|---|---|
| Juegan un segundo partido | 50 % o más | 30–50 % | menos de 30 % |
| Dejan el primer partido a medias | menos de 25 % | 25–40 % | más de 40 % |

Son umbrales nuestros, puestos antes de ver los datos para no engañarnos después; no son cifras de Roblox.

## Fuera del prototipo
Tienda y compras, cromos, ELO, clasificación, torneos, lobby común, personalización, otros juegos, chat propio, efecto en el tiro, repeticiones. Si funciona, lo primero en volver será el estadio común y los cromos, que es lo que nos diferencia.

## Riesgos
| Riesgo | Qué hacemos |
|---|---|
| El balón online se siente mal | Es la fase 1. Si no sale, se para ahí |
| Parece otro juego de fútbol más | Partidos de 3 minutos sin esperas ahora; estadio y cromos después |
| En móvil hay demasiado que controlar | Tres botones, pase asistido y cámara que sigue el balón |
| No entra gente | Con bots se puede jugar en solitario; el prototipo no busca cifras grandes |
| Cambian las reglas de Roblox | Revisar requisitos de publicación antes de la fase 5 |

## Fuentes
- Server Authority: [anuncio oficial](https://devforum.roblox.com/t/full-release-ship-fair-and-competitive-games-with-server-authority/4727993) y [guía de la comunidad](https://github.com/MrChickenRocket/Server-Authority-Tutorial-Cakeman/blob/main/docs/reference/server-authority.md), de la que salen los detalles técnicos. La documentación oficial no se pudo abrir desde la nube: contrastarla al empezar la fase 1.
- Pruebas con invitados: [anuncio](https://devforum.roblox.com/t/a-simpler-path-to-publish-plus-invite-early-testers/4930524).
- [Rojo](https://github.com/rojo-rbx/rojo/releases).
