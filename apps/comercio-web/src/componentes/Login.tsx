import { useState, type FormEvent } from 'react';
import { ErrorApi, login } from '../api';
import type { Sesion } from '../sesion';
import { IconoAlerta, IconoCampana, IconoMenu, IconoResumen, Logo } from './Iconos';

interface Props {
  /** Mensaje que trae quien mandó de vuelta al login (por ejemplo, "Tu sesión venció"). */
  aviso: string | null;
  alEntrar: (sesion: Sesion) => void;
}

const VENTAJAS = [
  { icono: IconoCampana, titulo: 'Pedidos al instante', texto: 'Suena una alerta apenas un cliente paga.' },
  { icono: IconoMenu, titulo: 'Tu menú siempre al día', texto: 'Precios y stock se actualizan en la app del cliente.' },
  { icono: IconoResumen, titulo: 'Todo en un vistazo', texto: 'Qué se agotó y qué está por agotarse.' },
];

export function Login({ aviso, alEntrar }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const { access_token, usuario } = await login(email, password);
      if (usuario.rol !== 'COMERCIO') {
        setError('Este panel es solo para comercios.');
        return;
      }
      alEntrar({ token: access_token, usuario });
    } catch (err) {
      if (err instanceof ErrorApi && err.status === 401) setError('Email o contraseña incorrectos.');
      else if (err instanceof ErrorApi && err.status === 429) setError('Demasiados intentos. Espera un minuto y vuelve a probar.');
      else setError('No se pudo conectar con el servidor.');
    } finally {
      setEnviando(false);
    }
  }

  const mensaje = error ?? aviso;
  const campo =
    'w-full rounded-sm border border-tinta-300 bg-white px-3.5 py-2.5 text-[15px] text-tinta-900 shadow-sm transition placeholder:text-tinta-500 focus:border-marca-500 focus:outline-none focus:ring-4 focus:ring-marca-100';

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* Lado de la marca: solo en pantallas anchas. */}
      <aside className="relative hidden overflow-hidden bg-tinta-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-marca-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 h-96 w-96 rounded-full bg-marca-600/20 blur-3xl" />
        <Logo claro />
        <div className="relative max-w-md">
          <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-marca-500">Antojo Socios · Managua</p>
          <p className="text-4xl font-extrabold leading-tight tracking-tight">Recibe pedidos, cuida tu menú y vende más.</p>
          <ul className="mt-10 flex flex-col gap-6">
            {VENTAJAS.map(({ icono: Icono, titulo, texto }) => (
              <li key={titulo} className="flex gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-white/10 text-marca-500">
                  <Icono />
                </span>
                <span>
                  <span className="block font-semibold">{titulo}</span>
                  <span className="text-sm text-white/60">{texto}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-white/40">© Antojo · Delivery en Managua, Nicaragua</p>
      </aside>

      <main className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-10 lg:hidden">
            <Logo />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-tinta-900">Panel del comercio</h1>
          <p className="mt-2 text-[15px] text-tinta-500">Entra con la cuenta de tu negocio.</p>

          <form onSubmit={entrar} className="mt-8 flex flex-col gap-5">
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-tinta-700">
              Email
              <input
                type="email"
                required
                autoComplete="username"
                placeholder="tu-negocio@correo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={campo}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-tinta-700">
              Contraseña
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={campo}
              />
            </label>
            {mensaje && (
              <p role="alert" className="flex items-start gap-2 rounded-sm border border-peligro-500/20 bg-peligro-50 px-3.5 py-3 text-sm font-medium text-peligro-500">
                <IconoAlerta tamano={18} className="mt-px shrink-0" />
                {mensaje}
              </p>
            )}
            <button
              type="submit"
              disabled={enviando}
              className="mt-1 rounded-md bg-marca-500 px-4 py-3 text-[15px] font-bold text-white shadow-sm transition hover:bg-marca-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {enviando ? 'Entrando…' : 'Entrar'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
