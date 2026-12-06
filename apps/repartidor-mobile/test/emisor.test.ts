import { SesionVencida, type Punto } from '../src/api';
import { EmisorUbicacion } from '../src/emisor';

const punto: Punto = { lat: -34.6037, lng: -58.3816 };

describe('EmisorUbicacion', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function crear(enviar = vi.fn(async () => undefined)) {
    const alVencer = vi.fn();
    const alError = vi.fn();
    const emisor = new EmisorUbicacion({ obtenerPosicion: async () => punto, enviar, intervaloMs: 5_000, alVencer, alError });
    return { emisor, enviar, alVencer, alError };
  }

  it('manda la posición al iniciar y después cada 5 s', async () => {
    const { emisor, enviar } = crear();

    emisor.iniciar();
    await vi.advanceTimersByTimeAsync(0);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar).toHaveBeenCalledWith(punto);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(enviar).toHaveBeenCalledTimes(3);
    emisor.detener();
  });

  it('al detenerlo deja de mandar', async () => {
    const { emisor, enviar } = crear();
    emisor.iniciar();
    await vi.advanceTimersByTimeAsync(0);

    emisor.detener();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(enviar).toHaveBeenCalledTimes(1);
    expect(emisor.encendido).toBe(false);
  });

  it('un error de red no lo corta: avisa y reintenta en la próxima vuelta', async () => {
    const enviar = vi.fn().mockRejectedValueOnce(new Error('sin señal')).mockResolvedValue(undefined);
    const { emisor, alError } = crear(enviar);

    emisor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(alError).toHaveBeenCalledWith(expect.objectContaining({ message: 'sin señal' }));
    expect(enviar).toHaveBeenCalledTimes(2);
    emisor.detener();
  });

  it('un 401 lo detiene y avisa que la sesión venció', async () => {
    const enviar = vi.fn().mockRejectedValue(new SesionVencida());
    const { emisor, alVencer } = crear(enviar);

    emisor.iniciar();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(alVencer).toHaveBeenCalledTimes(1);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(emisor.encendido).toBe(false);
  });

  it('si la red está lenta, no se amontonan envíos', async () => {
    let enCurso = 0;
    let maximo = 0;
    const enviar = vi.fn(async () => {
      enCurso++;
      maximo = Math.max(maximo, enCurso);
      await new Promise((r) => setTimeout(r, 12_000)); // tarda más que el intervalo
      enCurso--;
    });
    const { emisor } = crear(enviar);

    emisor.iniciar();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(maximo).toBe(1);
    emisor.detener();
  });
});
