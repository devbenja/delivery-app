import { useMemo } from 'react';
import { crearApi } from '../api';
import type { Sesion } from '../sesion';
import { PedidosNuevos } from './PedidosNuevos';
import { Productos } from './Productos';

interface Props {
  sesion: Sesion;
  alSalir: () => void;
  /** El gateway respondió 401: hay que volver a entrar. */
  alVencer: () => void;
}

export function Panel({ sesion, alSalir, alVencer }: Props) {
  const api = useMemo(() => crearApi(sesion.token), [sesion.token]);

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between bg-orange-600 px-6 py-3 text-white">
        <div>
          <p className="text-xs uppercase tracking-wide opacity-80">Panel del comercio</p>
          <p className="text-lg font-bold">{sesion.usuario.nombre}</p>
        </div>
        <button onClick={alSalir} className="rounded-lg bg-white/20 px-3 py-1 text-sm font-medium hover:bg-white/30">
          Salir
        </button>
      </header>
      <main className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[1fr_2fr]">
        <PedidosNuevos api={api} alVencer={alVencer} />
        <Productos api={api} comercioId={sesion.usuario.id} alVencer={alVencer} />
      </main>
    </div>
  );
}
