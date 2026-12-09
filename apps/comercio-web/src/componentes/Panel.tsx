import { useCallback, useMemo, useRef, useState, type ComponentType } from 'react';
import { crearApi, SesionVencida, type ManejoDeSesion, type PedidoEnCurso, type Producto } from '../api';
import type { Sesion } from '../sesion';
import { iniciales, resumenMenu, tonoDe } from '../visual';
import { Historial } from './Historial';
import { FotoDelLocal } from './FotoDelLocal';
import { Horario } from './Horario';
import { Cupones } from './Cupones';
import { IconoAlerta, IconoCaja, IconoCampana, IconoEtiqueta, IconoMenu, IconoReloj, IconoResumen, IconoSalir, Logo } from './Iconos';
import { PedidosEnCurso } from './PedidosEnCurso';
import { PedidosNuevos } from './PedidosNuevos';
import { Productos } from './Productos';

interface Props {
  sesion: Sesion;
  /** Quien renueva la pulsera (access token) cuando vence. */
  manejo: ManejoDeSesion;
  alSalir: () => void;
  /** La sesión no se pudo renovar: hay que volver a entrar. */
  alVencer: () => void;
  /** Se cerraron todas las sesiones del comercio, también esta. */
  alCerrarTodas: () => void;
}

const SECCIONES = [
  { id: 'resumen', nombre: 'Resumen', icono: IconoResumen },
  { id: 'pedidos', nombre: 'Pedidos', icono: IconoCampana },
  { id: 'historial', nombre: 'Historial', icono: IconoReloj },
  { id: 'menu', nombre: 'Menú', icono: IconoMenu },
  { id: 'horario', nombre: 'Horario', icono: IconoReloj },
  { id: 'cupones', nombre: 'Cupones', icono: IconoEtiqueta },
];

const fecha = () => new Date().toLocaleDateString('es-NI', { weekday: 'long', day: 'numeric', month: 'long' });

export function Panel({ sesion, manejo, alSalir, alVencer, alCerrarTodas }: Props) {
  const api = useMemo(() => crearApi(manejo), [manejo]);
  const [menuCuenta, setMenuCuenta] = useState(false);
  const [errorCuenta, setErrorCuenta] = useState<string | null>(null);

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
  // Las secciones le cuentan al panel lo que saben, para los indicadores de arriba.
  // "Por atender" = pedidos pagados (CONFIRMADO) que el comercio todavía no aceptó ni rechazó.
  const [porAtender, setPorAtender] = useState<number | null>(null);
  // Cada vez que el tablero cambia (un pedido avanzó, se rechazó o se entregó), el historial se vuelve a pedir.
  const [versionTablero, setVersionTablero] = useState(0);
  const firmaTablero = useRef<string | null>(null);
  const alCambiarTablero = useCallback((pedidos: PedidoEnCurso[]) => {
    setPorAtender(pedidos.filter((p) => p.estado === 'CONFIRMADO').length);
    const firma = pedidos.map((p) => `${p.id}:${p.estado}`).join('|');
    if (firmaTablero.current !== null && firmaTablero.current !== firma) setVersionTablero((v) => v + 1);
    firmaTablero.current = firma;
  }, []);
  const [productos, setProductos] = useState<Producto[] | null>(null);
  const resumen = productos ? resumenMenu(productos) : null;
  const nombre = sesion.usuario.nombre;

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Barra lateral (pantallas anchas). */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-tinta-200 bg-white px-4 py-6 lg:flex">
        <div className="px-2">
          <Logo />
          <p className="mt-1 pl-[46px] text-xs font-semibold uppercase tracking-wider text-tinta-500">Socios</p>
        </div>
        <nav aria-label="Secciones" className="mt-10 flex flex-col gap-1">
          {SECCIONES.map((s) => (
            <EnlaceSeccion key={s.id} {...s} contador={s.id === 'pedidos' ? porAtender : null} />
          ))}
        </nav>
        <div className="mt-auto rounded-lg bg-marca-50 p-4">
          <p className="text-sm font-bold text-marca-700">¿Suena la alerta?</p>
          <p className="mt-1 text-xs leading-relaxed text-marca-700/80">
            El navegador solo deja sonar el aviso después de que tocas la página una vez.
          </p>
        </div>
      </aside>

      {/* Barra superior. */}
      <header className="sticky top-0 z-10 border-b border-tinta-200 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
          <div className="lg:hidden">
            <Logo />
          </div>
          <p className="hidden text-sm font-medium text-tinta-500 first-letter:uppercase lg:block">{fecha()}</p>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-2 rounded-full bg-exito-50 px-3 py-1 text-xs font-bold text-exito-500 sm:flex">
              <span className="h-2 w-2 animate-pulse rounded-full bg-exito-500" />
              Recibiendo pedidos
            </span>
            <div className="relative border-l border-tinta-200 pl-3">
              <button
                type="button"
                aria-label="Tu cuenta"
                aria-haspopup="menu"
                aria-expanded={menuCuenta}
                onClick={() => setMenuCuenta((v) => !v)}
                className="flex items-center gap-2.5 rounded-md p-1 text-left transition hover:bg-tinta-100"
              >
                <span
                  className="grid h-9 w-9 place-items-center rounded-full text-sm font-bold text-tinta-900"
                  style={{ backgroundColor: tonoDe(nombre) }}
                  aria-hidden="true"
                >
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
                  <p className="px-3 pb-1 text-xs text-tinta-500">Útil si entraste desde una computadora ajena o perdiste el teléfono.</p>
                  {errorCuenta && (
                    <p role="alert" className="px-3 pb-1 text-xs font-semibold text-peligro-500">
                      {errorCuenta}
                    </p>
                  )}
                </div>
              )}
            </div>
            <button
              onClick={alSalir}
              className="flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100"
            >
              <IconoSalir tamano={18} />
              Salir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-8 sm:px-8">
        <section id="resumen" aria-label="Resumen del día" className="scroll-mt-24">
          <h1 className="text-2xl font-extrabold tracking-tight text-tinta-900">¡Hola! Así va tu negocio hoy</h1>
          <p className="mt-1 text-sm text-tinta-500">Los pedidos se actualizan solos cada 5 segundos.</p>
          <div className="mt-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Indicador
              titulo="Por atender"
              valor={porAtender}
              detalle={porAtender ? 'Pagados, esperando que los aceptes' : 'Todo al día'}
              icono={IconoCampana}
              tono={porAtender ? 'marca' : 'neutro'}
            />
            <Indicador titulo="Productos en el menú" valor={resumen?.productos ?? null} detalle="Lo que ven tus clientes" icono={IconoMenu} tono="neutro" />
            <Indicador
              titulo="Agotados"
              valor={resumen?.agotados ?? null}
              detalle={resumen?.agotados ? 'No aparecen para pedir' : 'Nada agotado'}
              icono={IconoAlerta}
              tono={resumen?.agotados ? 'peligro' : 'neutro'}
            />
            <Indicador
              titulo="Unidades en stock"
              valor={resumen?.unidades ?? null}
              detalle={resumen?.pocoStock ? `${resumen.pocoStock} con poco stock` : 'Stock saludable'}
              icono={IconoCaja}
              tono={resumen?.pocoStock ? 'aviso' : 'exito'}
            />
          </div>
        </section>

        <div id="pedidos" className="mt-8 scroll-mt-24">
          <PedidosEnCurso api={api} alVencer={alVencer} alCambiar={alCambiarTablero} />
        </div>

        <div id="historial" className="mt-8 scroll-mt-24">
          <Historial api={api} alVencer={alVencer} version={versionTablero} />
        </div>

        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div id="menu" className="order-2 scroll-mt-24 xl:order-1">
            <Productos api={api} comercioId={sesion.usuario.id} alVencer={alVencer} alCambiar={setProductos} />
          </div>
          <div id="avisos" className="order-1 scroll-mt-24 xl:sticky xl:top-24 xl:order-2">
            <PedidosNuevos api={api} alVencer={alVencer} />
          </div>
        </div>

        <div id="horario" className="mt-8 flex scroll-mt-24 flex-col gap-6">
          <FotoDelLocal api={api} comercioId={sesion.usuario.id} nombre={nombre} alVencer={alVencer} />
          <Horario api={api} alVencer={alVencer} />
        </div>

        <div id="cupones" className="mt-8 scroll-mt-24">
          <Cupones api={api} alVencer={alVencer} />
        </div>
      </main>
    </div>
  );
}

function EnlaceSeccion({ id, nombre, icono: Icono, contador }: { id: string; nombre: string; icono: ComponentType<{ tamano?: number }>; contador: number | null }) {
  return (
    <a
      href={`#${id}`}
      className="group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100 hover:text-tinta-900"
    >
      <span className="text-tinta-500 group-hover:text-marca-500">
        <Icono tamano={19} />
      </span>
      {nombre}
      {contador ? <span className="ml-auto rounded-full bg-marca-500 px-2 py-0.5 text-xs font-bold text-white">{contador}</span> : null}
    </a>
  );
}

const TONOS_INDICADOR = {
  marca: 'bg-marca-50 text-marca-500',
  peligro: 'bg-peligro-50 text-peligro-500',
  aviso: 'bg-aviso-50 text-aviso-500',
  exito: 'bg-exito-50 text-exito-500',
  neutro: 'bg-tinta-100 text-tinta-500',
};

function Indicador({
  titulo,
  valor,
  detalle,
  icono: Icono,
  tono,
}: {
  titulo: string;
  valor: number | null;
  detalle: string;
  icono: ComponentType<{ tamano?: number }>;
  tono: keyof typeof TONOS_INDICADOR;
}) {
  return (
    <article aria-label={titulo} className="rounded-lg border border-tinta-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-tinta-500">{titulo}</p>
        <span className={`grid h-9 w-9 place-items-center rounded-md ${TONOS_INDICADOR[tono]}`}>
          <Icono tamano={18} />
        </span>
      </div>
      <p className="mt-2 text-3xl font-extrabold tabular-nums tracking-tight text-tinta-900">
        {valor === null ? <span className="inline-block h-8 w-12 animate-pulse rounded-sm bg-tinta-100 align-middle" /> : valor.toLocaleString('es-NI')}
      </p>
      <p className="mt-1 text-xs font-medium text-tinta-500">{detalle}</p>
    </article>
  );
}
