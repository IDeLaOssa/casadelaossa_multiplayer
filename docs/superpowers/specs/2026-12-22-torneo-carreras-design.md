# Torneo de carreras y circuito GP Fernando Alonso — diseño

Aprobado por Iñigo el 2026-12-22 (idea 7 del brainstorm de mejoras).

## Por qué

Que los ~10 amigos jueguen más a menudo y se piquen más: un torneo de eliminatorias convierte las
carreras sueltas en una competición con cuadro, rondas y un campeón. Iñigo eligió un torneo que
dura unos días (cada pareja corre su cruce cuando le viene bien) y de un único juego: las
carreras. Para la final, un circuito nuevo, largo y complicado: **GP Fernando Alonso**.

## Objetivos

### 1. Circuito «GP Fernando Alonso»

- Circuito nuevo `'alonso'`, nombre «GP Fernando Alonso», trazado propio (no copia ningún
  circuito real). Asfalto, coche F1.
- El más largo del juego (≈ 2× la longitud de Mónaco) y el más exigente: recta larga de salida con
  frenada fuerte, serie de eses rápidas, horquilla muy cerrada, chicane y una zona lenta de curvas
  encadenadas antes de volver a meta.
- Anchura media (entre Mónaco 140 e Indianápolis 200) y poco margen fuera de pista.
- Aspecto de circuito permanente, distinto del callejero de Mónaco: tribunas, pianos rojos y
  blancos en las curvas, gradas cerca de meta (tema visual nuevo).
- **No es exclusivo**: se puede elegir en cualquier carrera normal (selector de circuito y vista
  previa), y es siempre el circuito de la final del torneo.

### 2. Torneo

- **Crear (solo admin)**, desde la pantalla de admin: nombre (p. ej. «Copa de Navidad»), días de
  inscripción (por defecto 2) y días por ronda (por defecto 3). Un solo torneo abierto a la vez.
- **Inscripción**: mientras está abierta, en el menú aparece una tarjeta del torneo con
  «Me apunto» / «Me borro» y la lista de apuntados. El admin cierra la inscripción cuando quiere
  (o al acabar el plazo, el admin la cierra con un botón; nada se cierra solo sin servidor).
  Mínimo 2 apuntados.
- **Sorteo del cuadro** al cerrar: tamaño = siguiente potencia de 2 (10 → 16). Cabezas de serie
  por ELO de carreras (mayor ELO = cabeza 1). Las exenciones (pasar la primera ronda sin correr)
  van a las mejores cabezas: con 10 apuntados, las 6 mejores. Emparejamiento estándar de cuadro
  (1 contra el último, etc.) para que las mejores cabezas no se crucen pronto.
- **Cruces**: cada cruce tiene dos jugadores, un circuito sorteado entre los existentes (el mismo
  para los dos; la **final siempre en GP Fernando Alonso**) y una fecha límite (inicio de la ronda
  + días por ronda). Una ronda empieza cuando se decide su último cruce previo… más simple: cada
  cruce empieza cuando sus dos jugadores están definidos, y su fecha límite cuenta desde ese momento.
- **Jugar un cruce**: en el menú, «Copa de Navidad · Cuartos: te toca contra Beto · quedan 2 días»
  con «Retar», que envía un reto normal de carreras con las opciones del cruce
  (`circuit`, `tournament`, `slot`). Una sola carrera; cuenta para el ELO como cualquier carrera.
  El ganador avanza solo en el cuadro al terminar la partida. Un empate no decide: el cruce sigue
  pendiente y se vuelve a correr.
- **Plazo vencido** sin carrera decidida: cualquiera de los dos jugadores (o el admin) puede pulsar
  «Pasar por plazo», que hace avanzar al de **más ELO en carreras** (desempate: la mejor cabeza de
  serie).
- **Admin**: puede fijar a mano el ganador de cualquier cruce pendiente (por si alguien avisó de
  que no podía) y cancelar el torneo.
- **Pantalla del cuadro** `#/torneo/<id>`: rondas en columnas (Octavos, Cuartos, Semifinal,
  Final; con 16 plazas la primera es «Octavos»), cada cruce con los dos avatares/nombres, el
  circuito, el estado (pendiente con días restantes, ganador y cómo: carrera, plazo, admin,
  exento). En iPhone se desplaza en horizontal por rondas.
- **Campeón**: al decidirse la final, el torneo queda terminado con su campeón. El campeón del
  último torneo terminado lleva un 🏆 junto a su nombre (menú, amigos, ranking, perfil, VS) hasta
  que termine el siguiente; el perfil lista «Campeón de: Copa de Navidad (dic 2026)…».

## No-objetivos

Torneos de otros juegos o mezclados, grupos/liguilla, más de un torneo abierto a la vez,
inscripción cerrada automáticamente, notificaciones push (descartadas por Iñigo), apuestas,
repetir carreras en un cruce ya decidido, ELO propio del torneo.

## Anti-objetivos

- Que alguien pueda avanzar sin haber ganado la carrera de su cruce (o sin que haya vencido el
  plazo, o sin ser admin): las reglas de Firestore lo impiden.
- Que una carrera fuera del torneo, o de otro cruce, o en otro circuito, cuente para un cruce.
- Que el torneo bloquee el uso normal de la app (retos normales siguen igual).

## Restricciones

- Firebase Spark, sin Cloud Functions: las reglas de Firestore son la única frontera de
  seguridad. Iñigo despliega reglas nuevas (`npx firebase deploy --only firestore:rules`).
- Retos: ya admiten `options` (mapa ≤ 10 claves) y la partida copia las opciones del reto; los
  retos con opciones dadas se envían directos (`startChallengeFlow` con `options`).
- Las partidas de carreras terminan con `reports` de los dos jugadores; `status` pasa a
  `finished` (coinciden) o `disputed` (no coinciden; lo resuelve el admin) y luego `applied`.
  Puede haber empate (`winner: 'draw'`).
- GitHub Pages, iPhone primero, textos en español, tests con nombres y correos ficticios.

## Enfoques considerados

- **Dónde vive el cuadro**: (a) `tournaments/{tid}` + subcolección `tournaments/{tid}/slots/{sid}`
  (un documento por cruce) — elegido: las reglas validan cada cruce por separado y con pocas
  lecturas; (b) el cuadro entero como array en el documento del torneo — validar arrays anidados
  en reglas es frágil y cada escritura reescribe todo.
- **Quién hace avanzar al ganador**: (a) los propios jugadores (o cualquiera) al ver la partida
  terminada, y las reglas comprueban la partida — elegido, sin servidor; (b) solo el admin — el
  torneo se pararía cuando él no esté.
- **Plazo vencido**: (a) avanza el de más ELO, con botón — elegido por Iñigo; (b) sorteo;
  (c) avanza quien lo intentó — exige registrar intentos.

## Modelo de datos (propuesta del controlador; el constructor puede ajustar nombres)

- `tournaments/{tid}`: `name`, `game: 'racing'`, `status: 'signup' | 'running' | 'finished' |
  'cancelled'`, `createdBy`, `createdAt`, `signupUntil`, `roundDays`, `size` (al sortear),
  `champion` (uid | null), `finishedAt`.
- `tournaments/{tid}/entries/{uid}`: `{ uid, at }` — crear/borrar solo el propio y solo en
  `signup`.
- `tournaments/{tid}/slots/{sid}` con `sid = r<ronda>-<índice>` (ronda 0 = primera): `round`,
  `index`, `a`, `b` (uid | null), `seedA`, `seedB`, `eloA`, `eloB` (al sortear, para el plazo),
  `circuit`, `startedAt` (cuando quedan definidos los dos), `deadline`, `winner` (uid | null),
  `how: 'race' | 'deadline' | 'admin' | 'bye' | null`, `matchId`.
- Avance: al fijar `winner` de `r<k>-<i>`, en la misma escritura por lotes se coloca al ganador en
  `r<k+1>-<⌊i/2⌋>` (`a` si i es par, `b` si impar) y, si ese cruce queda completo, su `startedAt` y
  `deadline`. Si `r<k>` era la final, el torneo pasa a `finished` con `champion`.
- Reglas, por cruce: `how == 'race'` solo si `matchId` es una partida con `game == 'racing'`,
  `options.tournament == tid`, `options.slot == sid`, `options.circuit == circuit`,
  `players` = {a, b}, `status in ['finished', 'applied']` y el ganador de sus `reports`
  coincide con `winner` (no empate); `how == 'deadline'` solo si `request.time > deadline` y
  `winner` es el de más ELO (`eloA`/`eloB`, desempate por cabeza de serie); `how == 'admin'` solo
  admin. El sorteo (crear todos los cruces) y cerrar la inscripción, solo admin.

## Decisiones del constructor

- Trazado exacto del circuito (puntos de `fillet`/`spline`), su tema visual y su vista previa.
- Cálculo concreto del cuadro con exenciones y el emparejamiento por cabezas de serie (función
  pura con tests).
- Nombres de rondas, diseño visual del cuadro y de la tarjeta del menú.
- Cómo se detecta en el cliente que una partida del torneo ha terminado para escribir el avance
  (p. ej. al ver el resultado, y también desde la tarjeta del menú si quedó sin escribir).

## Respuestas a la revisión del constructor (decisiones del controlador)

- **Abandono a mitad de carrera:** se usa el flujo que ya existe. El que se queda reclama el
  abandono; la partida pasa a `finished` cuando el que se fue vuelve a abrir la app (admite la
  derrota al entrar). Si no vuelve antes del plazo, el admin fija el ganador a mano. La tarjeta
  del cruce lo dice: «Esperando a que Beto confirme el abandono · el admin puede decidir».
- **Carrera frente a plazo:** una carrera del cruce siempre gana al botón de plazo. Al aceptar un
  reto del torneo, en la misma escritura por lotes en que se crea la partida, se anota la partida
  en el cruce (`matchId`, permitido solo si la partida nueva tiene `options.tournament/slot`
  de ese cruce y sus jugadores son `a` y `b`). «Pasar por plazo» solo se permite con
  `request.time > deadline` y sin partida anotada, o con la partida anotada terminada en
  empate. Tras un empate se puede anotar una partida nueva. «Retar» sigue disponible después del
  plazo mientras nadie haya pulsado «Pasar por plazo».
