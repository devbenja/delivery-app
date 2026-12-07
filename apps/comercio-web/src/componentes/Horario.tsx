// "Horario de atención" (Fase 14): a qué hora abre el comercio cada día, en hora de Managua.
// Contrato: contracts/api/catalogo.openapi.yaml v0.2.0 (GET y PUT /comercios/me/horario).
// Fuera de horario, catálogo rechaza los pedidos (COMERCIO_CERRADO) y la app del cliente lo muestra cerrado.
import { useEffect, useRef, useState } from 'react';
import { DIAS, ErrorApi, SesionVencida, type Api, type Dia, type Franja, type HorarioComercio, type Semana } from '../api';
import { IconoAlerta, IconoBasura, IconoMas, IconoReloj } from './Iconos';

interface Props {
  api: Api;
  alVencer: () => void;
}

/** El contrato admite hasta 3 franjas por día (p. ej. desayuno, almuerzo y cena). */
const MAX_FRANJAS = 3;
const FRANJA_NUEVA: Franja = { abre: '08:00', cierra: '20:00' };

const NOMBRE: Record<Dia, string> = {
  lunes: 'lunes',
  martes: 'martes',
  miercoles: 'miércoles',
  jueves: 'jueves',
  viernes: 'viernes',
  sabado: 'sábado',
  domingo: 'domingo',
};

// El <input type="time"> no conoce "24:00": la medianoche del cierre se muestra como 00:00 y se guarda como 24:00.
const aPantalla = (hora: string) => (hora === '24:00' ? '00:00' : hora);
const aContrato = (f: Franja): Franja => ({ abre: f.abre, cierra: f.cierra === '00:00' ? '24:00' : f.cierra });

const sufijo = (i: number) => (i === 0 ? '' : ` (${i + 1})`);

/** "semana.martes[0]" → "El martes"; "semana.sabado" → "El sábado". */
function dondeDice(campo: string): string {
  const dia = DIAS.find((d) => campo.startsWith(`semana.${d}`));
  return dia ? `El ${NOMBRE[dia]}` : campo;
}

export function Horario({ api, alVencer }: Props) {
  const [horario, setHorario] = useState<HorarioComercio | null>(null);
  const [semana, setSemana] = useState<Semana | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [errores, setErrores] = useState<string[]>([]);
  const alVencerRef = useRef(alVencer);
  useEffect(() => {
    alVencerRef.current = alVencer;
  }, [alVencer]);

  const fallar = (err: unknown, mensaje: string) => {
    if (err instanceof SesionVencida) return alVencerRef.current();
    if (err instanceof ErrorApi && err.errores.length) return setErrores(err.errores.map((e) => `${dondeDice(e.campo)}: ${e.mensaje}`));
    setErrores([err instanceof ErrorApi ? err.message : mensaje]);
  };

  const mostrar = (h: HorarioComercio) => {
    setHorario(h);
    setSemana(Object.fromEntries(DIAS.map((d) => [d, h.semana[d].map((f) => ({ abre: f.abre, cierra: aPantalla(f.cierra) }))])) as Semana);
  };

  useEffect(() => {
    let activo = true;
    api
      .horario()
      .then((h) => activo && mostrar(h))
      .catch((err) => activo && fallar(err, 'No se pudo cargar el horario. Prueba de nuevo en un momento.'));
    return () => {
      activo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const cambiar = (dia: Dia, franjas: Franja[]) => {
    setSemana((s) => (s ? { ...s, [dia]: franjas } : s));
    setGuardado(false);
  };

  const copiarLunes = () => {
    if (!semana) return;
    setSemana(Object.fromEntries(DIAS.map((d) => [d, semana.lunes.map((f) => ({ ...f }))])) as Semana);
    setGuardado(false);
  };

  const guardar = async () => {
    if (!semana) return;
    setGuardando(true);
    setErrores([]);
    try {
      const enviado = Object.fromEntries(DIAS.map((d) => [d, semana[d].map(aContrato)])) as Semana;
      mostrar(await api.guardarHorario(enviado));
      setGuardado(true);
    } catch (err) {
      fallar(err, 'No se pudo guardar el horario. Prueba de nuevo en un momento.');
    } finally {
      setGuardando(false);
    }
  };

  const estado = !horario ? null : !horario.configurado ? 'sin' : horario.abierto_ahora ? 'abierto' : 'cerrado';

  return (
    <section aria-labelledby="horario-titulo" className="rounded-lg border border-tinta-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-tinta-200 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-md bg-marca-50 text-marca-500">
            <IconoReloj tamano={18} />
          </span>
          <div>
            <h2 id="horario-titulo" className="text-lg font-bold text-tinta-900">
              Horario de atención
            </h2>
            <p className="text-xs text-tinta-500">En hora de Managua. Cerrar a las 00:00 es abrir hasta la medianoche.</p>
          </div>
        </div>
        {estado === 'abierto' && <span className="rounded-full bg-exito-50 px-3 py-1 text-xs font-bold text-exito-500">Abierto ahora</span>}
        {estado === 'cerrado' && <span className="rounded-full bg-tinta-100 px-3 py-1 text-xs font-bold text-tinta-700">Cerrado ahora</span>}
        {estado === 'sin' && <span className="rounded-full bg-aviso-50 px-3 py-1 text-xs font-bold text-aviso-500">Sin horario</span>}
      </header>

      {horario && !horario.configurado && (
        <p className="mx-5 mt-4 flex items-start gap-2 rounded-md bg-aviso-50 p-3 text-sm font-medium text-tinta-700">
          <span className="mt-0.5 text-aviso-500">
            <IconoAlerta tamano={16} />
          </span>
          Todavía no cargaste tu horario: tus clientes te ven cerrado y no pueden pedirte.
        </p>
      )}

      {semana === null ? (
        !errores.length && <div className="m-5 h-40 animate-pulse rounded-md bg-tinta-100" aria-label="Cargando" />
      ) : (
        <ul className="divide-y divide-tinta-100 px-5">
          {DIAS.map((dia) => (
            <DiaDeLaSemana key={dia} dia={dia} franjas={semana[dia]} alCambiar={(f) => cambiar(dia, f)} />
          ))}
        </ul>
      )}

      {errores.length > 0 && (
        <div role="alert" className="mx-5 mt-4 rounded-md bg-peligro-50 p-3 text-sm font-medium text-peligro-500">
          {errores.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}

      {semana && (
        <footer className="flex flex-wrap items-center justify-end gap-3 px-5 py-4">
          {guardado && (
            <span role="status" className="mr-auto text-sm font-semibold text-exito-500">
              Horario guardado
            </span>
          )}
          <button
            type="button"
            onClick={copiarLunes}
            className="rounded-md px-3 py-2 text-sm font-semibold text-tinta-700 transition hover:bg-tinta-100"
          >
            Copiar el lunes a todos los días
          </button>
          <button
            type="button"
            onClick={guardar}
            disabled={guardando}
            className="rounded-md bg-marca-500 px-4 py-2 text-sm font-bold text-white transition hover:bg-marca-600 disabled:opacity-60"
          >
            {guardando ? 'Guardando…' : 'Guardar horario'}
          </button>
        </footer>
      )}
    </section>
  );
}

function DiaDeLaSemana({ dia, franjas, alCambiar }: { dia: Dia; franjas: Franja[]; alCambiar: (f: Franja[]) => void }) {
  const nombre = NOMBRE[dia];
  const abierto = franjas.length > 0;
  const editar = (i: number, cambio: Partial<Franja>) => alCambiar(franjas.map((f, j) => (j === i ? { ...f, ...cambio } : f)));

  return (
    <li className="flex flex-wrap items-start gap-4 py-3">
      <label className="flex w-36 items-center gap-2 pt-2 text-sm font-semibold text-tinta-900">
        <input
          type="checkbox"
          aria-label={`Abierto el ${nombre}`}
          checked={abierto}
          onChange={(e) => alCambiar(e.target.checked ? [{ ...FRANJA_NUEVA }] : [])}
          className="h-4 w-4 accent-marca-500"
        />
        <span className="first-letter:uppercase">{nombre}</span>
      </label>

      {!abierto ? (
        <p className="pt-2 text-sm text-tinta-500">Cerrado</p>
      ) : (
        <div className="flex flex-col gap-2">
          {franjas.map((f, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <input
                type="time"
                aria-label={`Abre el ${nombre}${sufijo(i)}`}
                value={f.abre}
                onChange={(e) => editar(i, { abre: e.target.value })}
                className="rounded-md border border-tinta-200 px-2 py-1.5 tabular-nums"
              />
              <span className="text-tinta-500">a</span>
              <input
                type="time"
                aria-label={`Cierra el ${nombre}${sufijo(i)}`}
                value={f.cierra}
                onChange={(e) => editar(i, { cierra: e.target.value })}
                className="rounded-md border border-tinta-200 px-2 py-1.5 tabular-nums"
              />
              {franjas.length > 1 && (
                <button
                  type="button"
                  aria-label={`Quitar la franja${sufijo(i)} del ${nombre}`}
                  onClick={() => alCambiar(franjas.filter((_, j) => j !== i))}
                  className="rounded-md p-1.5 text-tinta-500 transition hover:bg-peligro-50 hover:text-peligro-500"
                >
                  <IconoBasura tamano={16} />
                </button>
              )}
            </div>
          ))}
          {franjas.length < MAX_FRANJAS && (
            <button
              type="button"
              aria-label={`Agregar otra franja el ${nombre}`}
              onClick={() => alCambiar([...franjas, { abre: '18:00', cierra: '22:00' }])}
              className="flex w-fit items-center gap-1 text-xs font-semibold text-marca-500 hover:text-marca-700"
            >
              <IconoMas tamano={14} />
              Otra franja (p. ej. almuerzo y cena)
            </button>
          )}
        </div>
      )}
    </li>
  );
}
