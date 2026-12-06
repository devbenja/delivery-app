// Un "ding-dong" hecho con Web Audio: no hace falta ningún archivo de sonido.
//
// Ojo: los navegadores no dejan sonar nada hasta que la persona toca la página al menos una vez
// (política de autoplay). Por eso el audio se "despierta" con el primer clic o tecla.
let contexto: AudioContext | undefined;

function obtenerContexto(): AudioContext | undefined {
  if (typeof AudioContext === 'undefined') return undefined;
  contexto ??= new AudioContext();
  return contexto;
}

/** Despierta el audio con la primera interacción de la persona con la página. */
export function prepararSonido(): void {
  const despertar = () => void obtenerContexto()?.resume();
  window.addEventListener('pointerdown', despertar, { once: true });
  window.addEventListener('keydown', despertar, { once: true });
}

export function sonarAlerta(): void {
  const ctx = obtenerContexto();
  if (!ctx || ctx.state !== 'running') return;
  [880, 660].forEach((frecuencia, i) => {
    const inicio = ctx.currentTime + i * 0.25;
    const oscilador = ctx.createOscillator();
    const volumen = ctx.createGain();
    oscilador.frequency.value = frecuencia;
    volumen.gain.setValueAtTime(0.2, inicio);
    volumen.gain.exponentialRampToValueAtTime(0.001, inicio + 0.22);
    oscilador.connect(volumen).connect(ctx.destination);
    oscilador.start(inicio);
    oscilador.stop(inicio + 0.22);
  });
}
