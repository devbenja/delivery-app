import { useState, type FormEvent } from 'react';
import { aSesion, ErrorApi, login } from '../api';
import type { Sesion } from '../sesion';
import { IconoAlerta, Logo } from './Iconos';

interface Props {
  aviso: string | null;
  alEntrar: (sesion: Sesion) => void;
}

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
      const respuesta = await login(email, password);
      if (respuesta.usuario.rol !== 'ADMIN') {
        // Otra llave: no abre esta puerta. La sesión que se acaba de abrir se cierra en el servidor.
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refresh_token: respuesta.refresh_token }),
        }).catch(() => undefined);
        setError('Este panel es solo para administradores.');
        return;
      }
      alEntrar(aSesion(respuesta));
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
    <main className="flex min-h-screen items-center justify-center bg-tinta-900 px-6 py-12">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-md">
        <Logo />
        <h1 className="mt-8 text-3xl font-extrabold tracking-tight text-tinta-900">Torre de control</h1>
        <p className="mt-2 text-[15px] text-tinta-500">Solo para el equipo de operaciones de Antojo.</p>

        <form onSubmit={entrar} className="mt-8 flex flex-col gap-5">
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-tinta-700">
            Email
            <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={campo} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-tinta-700">
            Contraseña
            <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={campo} />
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
            className="mt-1 rounded-md bg-tinta-900 px-4 py-3 text-[15px] font-bold text-white shadow-sm transition hover:bg-tinta-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {enviando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
        <p className="mt-6 text-xs leading-relaxed text-tinta-500">
          Las cuentas de administrador se crean desde la terminal del servidor, nunca desde el registro público.
        </p>
      </div>
    </main>
  );
}
