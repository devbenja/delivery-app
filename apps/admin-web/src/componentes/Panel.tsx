import { useMemo, useState } from 'react';
import { crearApi, SesionVencida, type ManejoDeSesion } from '../api';
import type { Sesion } from '../sesion';
import { iniciales, tonoDe } from '../visual';
import { Auditoria } from './Auditoria';
import { Comercios } from './Comercios';
import { IconoSalir, Logo } from './Iconos';
import { MensajesFallidos } from './MensajesFallidos';
import { Ganancias } from './Ganancias';
import { Cupones } from './Cupones';
import { Metricas } from './Metricas';
import { PedidosEnCurso } from './PedidosEnCurso';
import { Repartidores } from './Repartidores';

interface Props {
  sesion: Sesion;
  manejo: ManejoDeSesion;
  alSalir: () => void;
  alVencer: () => void;
  alCerrarTodas: () => void;
}

const SECCIONES = [
  ['metricas', 'Métricas'],
  ['pedidos', 'Pedidos'],
  ['repartidores', 'Repartidores'],
  ['comercios', 'Comercios'],
  ['ganancias', 'Ganancias'],
  ['cupones', 'Cupones'],
  ['mensajes', 'Mensajes fallidos'],
  ['auditoria', 'Auditoría'],
] as const;

export function Panel({ sesion, manejo, alSalir, alVencer, alCerrarTodas }: Props) {
  const api = useMemo(() => crearApi(manejo), [manejo]);
  const [menuCuenta, setMenuCuenta] = useState(false);
  const [errorCuenta, setErrorCuenta] = useState<string | null>(null);
  // Cada acción sobre un mensaje fallido agrega una línea a la auditoría: se vuelve a pedir.
  const [versionAuditoria, setVersionAuditoria] = useState(0);
  const nombre = sesion.usuario.nombre;

  async function cerrarTodas() {
    setErrorCuenta(null);
    try {
      await api.cerrarTodasLasSesiones();
      alCerrarTodas();
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setErrorCuenta('No se pudo cerrar las sesiones. Prueba de nuevo.');
    }
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-tinta-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="rounded-full bg-tinta-900 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-white">Torre de control</span>
          </div>
          <nav aria-label="Secciones" className="hidden gap-1 lg:flex">
            {SECCIONES.map(([id, texto]) => (
              <a key={id} href={`#${id}`} className="rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
                {texto}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <div className="relative">
              <button
                type="button"
                aria-label="Tu cuenta"
                aria-haspopup="menu"
                aria-expanded={menuCuenta}
                onClick={() => setMenuCuenta((v) => !v)}
                className="flex items-center gap-2.5 rounded-md p-1 text-left transition hover:bg-tinta-100"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full text-sm font-bold text-tinta-900" style={{ backgroundColor: tonoDe(nombre) }} aria-hidden="true">
                  {iniciales(nombre)}
                </span>
                <span className="hidden flex-col leading-tight sm:flex">
                  <span className="text-sm font-bold text-tinta-900">{nombre}</span>
                  <span className="text-xs text-tinta-500">{sesion.usuario.email}</span>
                </span>
              </button>
              {menuCuenta && (
                <div role="menu" aria-label="Tu cuenta" className="absolute right-0 top-full z-20 mt-2 w-72 rounded-lg border border-tinta-200 bg-white p-2 shadow-lg">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={cerrarTodas}
                    className="w-full rounded-md px-3 py-2 text-left text-sm font-semibold text-peligro-500 transition hover:bg-peligro-50"
                  >
                    Cerrar sesión en todos los dispositivos
                  </button>
                  {errorCuenta && (
                    <p role="alert" className="px-3 pb-1 text-xs font-semibold text-peligro-500">
                      {errorCuenta}
                    </p>
                  )}
                </div>
              )}
            </div>
            <button onClick={alSalir} className="flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100">
              <IconoSalir tamano={18} />
              Salir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-4 pb-16 pt-8 sm:px-8">
        <Metricas api={api} alVencer={alVencer} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <PedidosEnCurso api={api} alVencer={alVencer} />
          <Repartidores api={api} alVencer={alVencer} />
        </div>
        <Comercios api={api} alVencer={alVencer} />
        <Ganancias api={api} alVencer={alVencer} />
        <Cupones api={api} alVencer={alVencer} />
        <MensajesFallidos api={api} alVencer={alVencer} alResolver={() => setVersionAuditoria((v) => v + 1)} />
        <Auditoria api={api} alVencer={alVencer} version={versionAuditoria} />
      </main>
    </div>
  );
}
