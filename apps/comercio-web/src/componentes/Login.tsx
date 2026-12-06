import { useState, type FormEvent } from 'react';
import { ErrorApi, login } from '../api';
import type { Sesion } from '../sesion';

interface Props {
  /** Mensaje que trae quien mandó de vuelta al login (por ejemplo, "Tu sesión venció"). */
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
  return (
    <main className="mx-auto mt-24 max-w-sm rounded-2xl bg-white p-8 shadow">
      <h1 className="mb-6 text-2xl font-bold text-slate-800">Panel del comercio</h1>
      <form onSubmit={entrar} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Email
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Contraseña
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        {mensaje && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {mensaje}
          </p>
        )}
        <button
          type="submit"
          disabled={enviando}
          className="rounded-lg bg-orange-600 px-4 py-2 font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
        >
          Entrar
        </button>
      </form>
    </main>
  );
}
