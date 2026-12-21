# Fútbol sala: Shift contextual y apuntar con el ratón — diseño corto

Aprobado por Iñigo el 2026-12-21.

## Por qué

En ordenador hay dos teclas para dos acciones que nunca se usan a la vez (Shift regatea, Q roba), y el
chute sale siempre exactamente hacia donde se encara. Queremos un control más sencillo y un poco más
de precisión en el disparo, sin tocar el móvil.

## Qué

1. **Shift contextual.** Con balón, Shift regatea; sin balón, roba. Cada acción conserva su
   enfriamiento actual. Q sigue robando. El robo solo cuenta si la simulación local dice que no
   tengo el balón (la física ya lo exige: `hasBall` en `physics.ts`), así que un Shift con
   retardo de red no se convierte en un robo involuntario.
2. **Apuntar con el ratón.** Mientras se carga el chute, la dirección del disparo se desvía hacia
   el puntero del ratón **como máximo 20° a cada lado** del encare (`fx, fy`). Fuera de ese cono se
   queda en el borde. Si el ratón está detrás (más de 90° del encare) o no se ha movido sobre el
   campo, el chute sale recto. La flecha de chute dibuja la dirección real. Solo ratón
   (`pointerType === 'mouse'`); el móvil no cambia.
3. **Ayuda:** «Mover: WASD o flechas · Chutar: Espacio (mantén para cargar) · Apuntar: ratón ·
   Regate / Robar: Shift».

## No-objetivos

- Nada cambia en el móvil (dos botones táctiles, sin apuntar).
- Nada nuevo viaja por la red: cada lado simula su propio jugador; el chute ya se sincroniza como
  hoy con la velocidad del balón.

## Enfoques considerados

- **Shift:** (a) que una pulsación de Shift suba los dos contadores (`dribble` y `steal`) en el
  lector de entrada y dejar que la física elija por posesión — elegido, mínimo y ya protegido por
  `hasBall`; (b) decidir en el controlador con el mundo — más código para el mismo resultado.
- **Apuntar:** (a) el puntero se lee en coordenadas del campo desde el lienzo del fútbol y viaja en
  `PlayerInput` como punto del mundo; la física calcula el desvío limitado al chutar — elegido;
  (b) reutilizar `aimX/aimY` del `InputSource` genérico — están en píxeles del escenario del partido,
  no del lienzo escalado, y habría que conocer el escalado de Phaser fuera del juego.

## Decisiones del constructor

- Ángulo máximo 20° (`AIM_MAX_DEG` en `config.ts`).
- Cómo convertir el puntero a coordenadas del campo (rectángulo del lienzo con `Scale.FIT` y los
  márgenes `PITCH_MARGIN`).
