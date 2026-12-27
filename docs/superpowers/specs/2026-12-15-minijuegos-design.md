# Minijuegos entre amigos — Documento de diseño

Fecha: 2026-12-15 · Estado: aprobado

## 1. Intención

Una web privada para que un grupo cerrado de unos 10 amigos juegue partidas 1 contra 1 online a varios minijuegos, con un ranking ELO propio por juego y un ranking global. El valor está en el pique entre amigos: partidas cortas, retos directos a quien esté conectado y una clasificación justa que refleje quién es mejor en cada juego.

Se aloja gratis: frontend estático en GitHub Pages y Firebase (plan gratuito Spark) como backend.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**
- Cinco juegos 1v1 online: ajedrez, fútbol sala, baloncesto, carreras y air hockey. (El billar y el fútbol de cartas, previstos al principio, se descartaron el 2026-12-18.)
- ELO por juego + ranking global.
- Lista de amigos conectados con estado (libre / jugando) y retos directos.
- Avatar personalizable una única vez para fútbol y baloncesto.
- Jugable con teclado y ratón; arquitectura preparada para añadir controles táctiles (joystick flotante) más adelante.

**No-objetivos (por ahora)**
- Partidas de más de 2 jugadores, equipos o 2v2.
- Controles móviles (fase posterior; solo se deja preparada la capa de entrada).
- Emparejamiento automático con desconocidos, chat, espectadores.
- Contra la máquina (IA rival). El único "jugador" automático es el portero del fútbol.

**Anti-objetivos (fracaso aunque funcione)**
- Juegos con tirones o retraso que los hagan injugables online.
- Que alguien pueda inventarse victorias o tocar el ELO a mano.
- Que entre alguien de fuera del grupo.
- Que superar el plan gratuito de Firebase sea probable con el uso normal del grupo.
- Copiar juegos existentes: los juegos son propios, inspirados en el género (arcade 2D), con diseño, gráficos y circuitos originales.

## 3. Usuarios y acceso

- Inicio de sesión exclusivamente con cuenta de Google (Firebase Auth).
- Lista blanca de unos 10 correos guardada en Firestore (`config/allowlist`). Las reglas de seguridad rechazan cualquier lectura o escritura de quien no esté en la lista, aunque tenga el enlace.
- Un administrador (el creador del proyecto) con permisos extra: gestionar la lista blanca, reiniciar el avatar de alguien, anular o corregir el resultado de una partida.

## 4. Enfoques considerados

| Enfoque | A favor | En contra | Decisión |
|---|---|---|---|
| **Phaser 3 para los juegos + web normal (HTML/TS) para los menús** | Física, dibujado, sonido y entrada táctil ya resueltos; base común para seis juegos y ocho agentes | ~1 MB más de peso; estructura de escenas impuesta | **Elegido por el usuario** |
| Canvas a mano sin motor | Ligero, control total | Cada juego reimplementa física y entrada; mucho más tiempo | Descartado |
| Solo Firestore para la sincronización en tiempo real | Simple | 100–300 ms por escritura y cuota gratuita de escrituras agotada en minutos | Descartado para juegos de acción |

Red en tiempo real (decisión de Claude): conexión directa navegador-a-navegador (WebRTC DataChannel), con señalización y relé de respaldo por Firebase Realtime Database.

## 5. Arquitectura técnica

- **Lenguaje y build:** TypeScript + Vite. Despliegue a GitHub Pages con GitHub Actions al hacer push a `main`.
- **Interfaz general:** TypeScript sin framework pesado (decisión de Claude; el agente de interfaz puede proponer una librería ligera si lo justifica). Enrutado por hash (`#/lobby`, `#/ranking`…), compatible con GitHub Pages.
- **Juegos:** Phaser 3. Cada juego es un módulo independiente que se monta dentro de un contenedor de la interfaz. Phaser se carga de forma diferida al entrar en una partida.
  - Física Arcade: fútbol sala, baloncesto, air hockey.
  - Física Matter: carreras.
  - Billar: física propia escrita a mano (colisiones bola-bola y bola-banda precisas) dentro de Phaser solo para dibujar.
  - Ajedrez: sin física; reglas con la librería `chess.js` (validación de movimientos, jaque, tablas).
- **Firebase:**
  - Auth (Google).
  - Firestore: usuarios, avatares, ELO, retos, partidas, historial, configuración.
  - Realtime Database: presencia (conectado / jugando / desconectado con `onDisconnect`), señalización WebRTC y relé de respaldo.
  - Sin Cloud Functions (exigiría el plan de pago Blaze).
- **Gráficos:** estilo 2D plano y colorido, dibujado con formas y sprites propios sencillos; sin recursos de terceros con licencia dudosa. Interfaz en español.

### 5.1 Contrato entre la interfaz y los juegos

Todos los juegos implementan la misma interfaz, para que el agente de interfaz los integre sin conocer sus detalles:

```ts
type GameId = 'chess' | 'futsal' | 'basketball' | 'racing' | 'airhockey' | 'billiards' | 'cardsoccer';

interface GameModule {
  id: GameId;
  name: string;               // nombre visible en español
  mode: 'realtime' | 'turns';
  options?: GameOption[];     // p. ej. circuito en carreras
  mount(container: HTMLElement, session: MatchSession): GameInstance;
}

interface MatchSession {
  matchId: string;
  me: PlayerInfo;             // uid, nombre, avatar, elo en este juego
  opponent: PlayerInfo;
  isHost: boolean;            // el retador es el anfitrión
  options: Record<string, string>;
  net: NetChannel;            // enviar/recibir mensajes con el rival
  input: InputSource;         // capa de entrada abstracta (teclado/ratón hoy, táctil mañana)
  finish(result: MatchResult): void;  // la interfaz se encarga del ELO
}

interface GameInstance { destroy(): void; }

type MatchResult = { winner: 'me' | 'opponent' | 'draw'; score?: string; reason?: 'normal' | 'abandon' };
```

Los juegos no hablan con Firebase directamente: solo con `MatchSession`. El contrato definitivo lo fija el agente de sistema online en `src/core/contracts.ts`.

### 5.2 Capa de entrada

Los juegos no leen el teclado directamente; leen acciones abstractas (`moveX`, `moveY`, `aimX/aimY`, `action1` chutar/tirar, `action2` pasar, `dribble` regate, `steal` robar…). Hoy las produce un adaptador de teclado y ratón; en la fase móvil se añade un adaptador táctil (joystick flotante y botones) sin tocar los juegos.

### 5.3 Red durante las partidas

- **Juegos de acción (fútbol, baloncesto, carreras, air hockey):** modelo de anfitrión autoritativo. El anfitrión (retador) simula todo; el invitado envía sus entradas ~30 veces/s; el anfitrión envía instantáneas del estado ~20–30 veces/s y el invitado interpola. Predicción local del propio jugador en el invitado para que su movimiento se sienta inmediato. Excepción: en el air hockey cada lado es autoritativo sobre el disco en su mitad (ver §9.5).
- **Transporte:** WebRTC DataChannel (servidores STUN públicos). Señalización por Realtime Database. Si la conexión directa falla en 10 s, se usa la Realtime Database como relé a ~15 actualizaciones/s.
- **Fútbol de cartas:** simulación determinista en ambos clientes (lockstep). Solo se envían las cartas jugadas (carta, posición, tic de simulación) con un retraso de ejecución de unos 150 ms; el anfitrión envía cada pocos segundos un resumen del estado para detectar desincronizaciones.
- **Juegos por turnos (ajedrez, billar):** cada jugada se escribe en Firestore (ajedrez) o se envía como tiro (ángulo, fuerza, efecto) y ambos clientes simulan; el anfitrión manda el estado final de la mesa como referencia para corregir desvíos.
- **Desconexión:** si un jugador desaparece más de 30 s, pierde la partida. Abandonar voluntariamente cuenta como derrota.

## 6. Flujo de partida

1. En el lobby se ve la lista de amigos con su estado: conectado y libre, jugando, desconectado.
2. Retar: eliges a un amigo libre, el juego y sus opciones (circuito en carreras). Le llega una notificación en la web con aceptar / rechazar (caduca a los 30 s).
3. Al aceptar se crea la partida y ambos pasan a estado "jugando".
4. Al terminar: pantalla de resultado con el cambio de ELO de cada uno y botón de **revancha**.

## 7. Ranking ELO

- Cada jugador empieza con 1200 en cada juego.
- Puntuación esperada: `E = 1 / (1 + 10^((Rrival − Rpropio) / 400))`.
- Cambio: `Δ = K × (S − E)`, con `S` = 1 victoria, 0,5 empate, 0 derrota.
- `K = 40` durante las 10 primeras partidas de ese jugador en ese juego; después `K = 32`.
- Ganar siempre suma al menos +1 (y el perdedor pierde al menos 1).
- Ejemplo: 1700 gana a 800 → +1 (mínimo); 800 gana a 1700 → +31,8.
- **Global:** media de los ELO de los juegos con al menos 5 partidas jugadas. Quien no tenga ningún juego con 5 partidas aparece como "sin clasificar".
- **Validación sin servidor:** cada cliente escribe su versión del resultado en la partida. Cuando ambas coinciden, el segundo en reportar aplica el ELO a los dos jugadores en una transacción y marca la partida como aplicada. Las reglas de seguridad solo permiten modificar el ELO dentro de esa transacción, sobre una partida terminada y no aplicada en la que participa. Si los resultados no coinciden, la partida queda "en disputa" para el administrador. (Protección razonable para un grupo de amigos, no infalible.)
- Rankings visibles: uno por juego y el global, con número de partidas y victorias/derrotas.

## 8. Avatar

- La primera vez que alguien entra, antes del lobby, configura su avatar para fútbol y baloncesto: tono de piel, peinado, color de pelo, color de camiseta, color de pantalón, número de dorsal (0–99) y zapatillas (entre varias).
- Vista previa en vivo. Cada persona puede cambiar el suyo cuando quiera desde «Mi cromo»; el administrador puede reiniciar el de cualquiera.
- El avatar se dibuja por capas para que los juegos lo pinten con los colores elegidos.

## 9. Los juegos

Todas las duraciones y valores son iniciales y se ajustan probando.

### 9.1 Ajedrez
- Reglas completas mediante `chess.js`. Tablero con arrastrar o hacer clic.
- Control de tiempo: 5 min + 3 s por jugada (decisión de Claude).
- Tablas por acuerdo, ahogado, repetición, material insuficiente. Rendirse.

### 9.2 Fútbol sala (1v1)
- Arcade 2D, cancha vista desde arriba. Partido de 3 minutos; empate → gol de oro.
- Un jugador por bando con su avatar + **portero automático** en cada portería, de tamaño normal: se mueve por la línea siguiendo el balón con reflejos limitados (los tiros colocados y potentes pueden entrar). Su dificultad es ajustable.
- Acciones: mover, chutar (con carga de potencia), **regate** (quiebro rápido, recarga 2–3 s), **robar**. Si el regate coincide con el intento de robo, el robo falla y el defensor queda descolocado un instante.

### 9.3 Baloncesto (1v1)
- Arcade 2D, media pista. Partido de 3 minutos o a 21 puntos (lo que antes ocurra); empate → canasta de oro.
- Acciones: mover, tirar con medidor de precisión/fuerza, **regate/crossover** (recarga 2–3 s), **robar** y **taponar**. Mismo duelo regate contra robo que en fútbol.
- Canastas de 2 y 3 puntos según la distancia; tras canasta, el balón cambia de posesión.

### 9.4 Carreras
- Coches vistos desde arriba, física Matter (derrapes, choques entre coches y con muros).
- 3–4 circuitos originales al inicio, con distintos trazados y superficies. El retador elige el circuito o "al azar". 3 vueltas.
- Gana quien cruce primero la meta tras la última vuelta.

### 9.5 Air hockey
- Mesa vista desde arriba; cada uno controla su mazo con el ratón dentro de su mitad.
- Gana el primero en llegar a 7 goles.
- Física propia determinista (subpasos contra el efecto túnel) con rebotes en bandas; Phaser solo dibuja. (Cambio respecto a «Física Arcade»: hacía falta control fino de colisiones y subpasos.)
- **Cada lado es autoritativo sobre el disco en su mitad** (antes lo era el anfitrión en toda la mesa: el mazo del invitado le llegaba con 200–300 ms de retraso y el disco lo atravesaba). Los dos simulan a 60 Hz y mueven su mazo en local; el disco lo simula el lado en cuya mitad está. Al cruzar el centro, el dueño cede el disco con su estado completo (contador de traspasos `hseq`, repetido hasta que el otro lo confirma) y el que lo recibe lo adelanta según la latencia medida con `hi`/`ho`. El otro lado estima el disco sin mazos y corrige poco a poco. Así los choques con un mazo los calcula siempre el navegador de quien golpea.
- El anfitrión sigue siendo la autoridad del marcador, del final y de la reanudación tras recargar: los goles en la portería de arriba los ve el invitado y se los avisa al anfitrión, que los suma una sola vez.
- Velocidad máxima del disco: 1150 u/s.

### 9.6 Billar (bola 8) — DESCARTADO
> **Descartado** por decisión de Iñigo (2026-12-18): no se hará. Se quita del catálogo; el id sigue en `GameId` y en las reglas. Lo de abajo queda solo como histórico.

- Reglas de bola 8 simplificadas: lisas / rayadas, falta por meter la blanca, la 8 al final.
- Apuntar con el ratón, fuerza arrastrando, efecto opcional.
- Física propia determinista para que el tiro se reproduzca igual en ambos clientes; el anfitrión manda el estado final para corregir diferencias.

### 9.7 Fútbol de cartas (estrategia en tiempo real) — DESCARTADO
> **Descartado** por decisión de Iñigo (2026-12-18): no se hará. Se quita del catálogo; el id sigue en `GameId` y en las reglas. Lo de abajo queda solo como histórico.

- Juego original del género "estrategia de cartas en tiempo real": nombre, personajes, cartas y aspecto propios, sin copiar juegos existentes. Nombre definitivo pendiente (provisional: "Fútbol de cartas").
- Campo visto desde arriba, un balón y una portería por lado. Partido de 3 minutos; empate → gol de oro.
- Barra de energía de 0 a 10 que sube 1 cada 2 s (doble velocidad en el último minuto).
- Mazo de 8 cartas elegidas entre **todas** las disponibles (todas desbloqueadas desde el principio; sin progresión ni niveles, para que el ELO mida solo la habilidad). Mano de 4 cartas; al jugar una, entra la siguiente del mazo.
- Las cartas se sueltan en tu mitad del campo. Los personajes actúan solos según su comportamiento; el jugador no los controla directamente.
- Cartas iniciales propuestas (decisión de Claude, a equilibrar probando):

| Carta | Coste | Comportamiento |
|---|---|---|
| Corredor | 2 | Muy rápido, va al balón y lo empuja hacia la portería rival |
| Delantero | 3 | Conduce el balón hacia la portería y chuta cerca del área |
| Cañonero | 4 | Lento; chuta muy fuerte desde lejos |
| Extremo | 3 | Sube por la banda y centra hacia el área |
| Gemelos | 4 | Dos jugadores pequeños y rápidos |
| Defensa | 3 | Se queda atrás e intercepta balones |
| Placador | 3 | Derriba al rival más cercano |
| Muro | 5 | Pesado y lento; bloquea una zona |
| Guardameta | 4 | Se coloca bajo tu portería durante 12 s |
| Capitán | 5 | Acelera a los compañeros cercanos |
| Ráfaga (acción) | 2 | Empuja el balón en una dirección |
| Barro (acción) | 3 | Zona que ralentiza durante 6 s |
| Silbato (acción) | 4 | Aturde a los rivales de una zona 2 s |

- Física y comportamientos propios y deterministas (paso fijo, sin `Math.random` sin semilla); Phaser solo dibuja.

## 10. Pantallas

1. **Entrar con Google** (y mensaje claro si tu correo no está en la lista).
2. **Crear avatar** (la primera vez; después se cambia desde «Mi cromo»).
3. **Lobby:** cuadrícula de juegos + panel de amigos con estado y botón "Retar"; retos entrantes.
4. **Partida:** contenedor del juego + marcador + nombres y avatares.
5. **Resultado:** ganador, cambio de ELO, revancha, volver al lobby.
6. **Rankings:** pestaña por juego + global.
7. **Perfil:** ELO por juego, historial de partidas, cara a cara contra cada amigo.
8. **Administración:** lista blanca, reiniciar avatares, partidas en disputa.
9. **Mazo (fútbol de cartas):** elegir y guardar el mazo de 8; se puede cambiar cuando quieras, fuera de partida.

## 11. Agentes de Claude Code

Nueve agentes en `.claude/agents/`, todos trabajando a partir de este documento:

| Agente | Responsabilidad |
|---|---|
| `sistema-online` | Firebase (Auth, Firestore, RTDB, reglas), presencia, retos, partidas, ELO, red (WebRTC + relé), `contracts.ts`, capa de entrada |
| `interfaz-general` | Web principal, navegación, lobby, rankings, perfil, avatar, administración, estilo visual; integra los juegos y coordina a los demás |
| `juego-ajedrez` | Ajedrez |
| `juego-futbol-sala` | Fútbol sala con portero automático |
| `juego-baloncesto` | Baloncesto |
| `juego-carreras` | Carreras y circuitos |
| `juego-air-hockey` | Air hockey |
| `juego-billar` | Billar con física propia |
| `juego-futbol-cartas` | Fútbol de cartas: cartas, comportamientos, simulación determinista |

Coordinación: `sistema-online` define el contrato (`src/core/contracts.ts`); los agentes de juego solo implementan `GameModule` dentro de `src/games/<juego>/` y no tocan nada fuera de su carpeta; `interfaz-general` registra cada juego en `src/games/registry.ts` y es el único que modifica la interfaz. Cualquier cambio del contrato se pide a `sistema-online`.

## 12. Fases

1. **Base:** proyecto, despliegue, Auth + lista blanca, avatar, lobby con presencia, retos, ELO, rankings + **ajedrez** (valida todo el flujo sin red en tiempo real).
2. **Air hockey:** valida la red en tiempo real con el juego más simple.
3. **Fútbol sala y baloncesto.**
4. **Carreras** (el billar se descartó el 2026-12-18; ver `2026-12-18-carreras-design.md`).
5. ~~**Fútbol de cartas.**~~ Descartada (2026-12-18).
6. **Móvil:** adaptador táctil con joystick flotante y botones; interfaz adaptable.

## 13. Decisiones dejadas al constructor

- Valores concretos de jugabilidad (velocidades, recargas, dificultad del portero) — se ajustan probando.
- Diseño visual concreto (paleta, tipografía) dentro del estilo 2D plano y colorido.
- Estructura interna de cada juego.
- Uso de una librería ligera para la interfaz general si aporta claramente.
