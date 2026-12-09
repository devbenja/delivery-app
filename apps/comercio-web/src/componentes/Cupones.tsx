// "Cupones" (Fase 22, docs/adr/018-cupones.md): el comercio crea descuentos para su negocio, con vencimiento,
// compra mínima y límites de uso, ve cuántas veces se usaron y los desactiva. Un cupón no se borra.
// Contrato: contracts/api/pedidos.openapi.yaml v0.9.0, por el gateway (/api/cupones).
import { useEffect, useRef, useState } from 'react';
import { ErrorApi, SesionVencida, type Api } from '../api';
import { cuerpoDelFormulario, estadoDelCupon, fechaCorta, FORMULARIO_VACIO, textoDescuento, type Cupon, type Formulario, type Tono } from '../cupones';
import { IconoEtiqueta } from './Iconos';

const TONOS: Record<Tono, string> = {
  exito: 'bg-exito-50 text-exito-500',
  neutro: 'bg-tinta-100 text-tinta-700',
  aviso: 'bg-aviso-50 text-aviso-500',
  peligro: 'bg-peligro-50 text-peligro-500',
};

const CAMPO = 'rounded-md border border-tinta-200 px-3 py-2 text-sm text-tinta-900 focus:border-marca-500 focus:outline-none';
const ETIQUETA = 'flex flex-col gap-1 text-xs font-semibold text-tinta-700';

export function Cupones({ api, alVencer }: { api: Api; alVencer: () => void }) {
  const [cupones, setCupones] = useState<Cupon[] | null>(null);
  const [form, setForm] = useState<Formulario>(FORMULARIO_VACIO);
  const [errores, setErrores] = useState<string[]>([]);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const alVencerRef = useRef(alVencer);
  useEffect(() => {
    alVencerRef.current = alVencer;
  }, [alVencer]);

  useEffect(() => {
    let activo = true;
    api
      .cupones()
      .then((c) => activo && setCupones(c))
      .catch((err) => {
        if (!activo) return;
        if (err instanceof SesionVencida) return alVencerRef.current();
        setErrorCarga('No se pudieron cargar los cupones.');
      });
    return () => {
      activo = false;
    };
  }, [api]);

  const cambiar = (campo: keyof Formulario) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [campo]: e.target.value }));

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    const r = cuerpoDelFormulario(form);
    if ('errores' in r) return setErrores(r.errores);
    setEnviando(true);
    setErrores([]);
    try {
      const nuevo = await api.crearCupon(r.cuerpo);
      setCupones((c) => [nuevo, ...(c ?? [])]);
      setForm(FORMULARIO_VACIO);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencerRef.current();
      if (err instanceof ErrorApi && err.errores.length) setErrores(err.errores.map((x) => `${x.campo}: ${x.mensaje}`));
      else setErrores([err instanceof ErrorApi ? err.message : 'No se pudo crear el cupón.']);
    } finally {
      setEnviando(false);
    }
  }

  async function desactivar(c: Cupon) {
    try {
      const actualizado = await api.desactivarCupon(c.id);
      setCupones((lista) => lista?.map((x) => (x.id === c.id ? actualizado : x)) ?? null);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencerRef.current();
      setErrorCarga(err instanceof ErrorApi ? err.message : 'No se pudo desactivar el cupón.');
    }
  }

  const porcentaje = form.tipo === 'PORCENTAJE';

  return (
    <section aria-labelledby="cupones-titulo" className="rounded-lg border border-tinta-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 border-b border-tinta-100 px-5 py-4">
        <span className="grid size-9 place-items-center rounded-md bg-marca-50 text-marca-600">
          <IconoEtiqueta tamano={18} />
        </span>
        <div>
          <h2 id="cupones-titulo" className="text-lg font-bold text-tinta-900">
            Cupones
          </h2>
          <p className="text-sm text-tinta-500">Descuentos en los productos de tu negocio (nunca en el envío). Cada uso cuenta una sola vez, aunque muchos lo canjeen a la vez.</p>
        </div>
      </div>

      <form onSubmit={(e) => void crear(e)} className="grid grid-cols-2 gap-3 border-b border-tinta-100 px-5 py-4 lg:grid-cols-4" noValidate>
        <label className={ETIQUETA}>
          Código
          <input value={form.codigo} onChange={cambiar('codigo')} maxLength={20} placeholder="MARTES2X1" className={`${CAMPO} uppercase`} />
        </label>
        <label className={`${ETIQUETA} col-span-2 lg:col-span-3`}>
          Descripción
          <input value={form.descripcion} onChange={cambiar('descripcion')} maxLength={120} placeholder="20 % los martes" className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          Tipo
          <select value={form.tipo} onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value as Formulario['tipo'], tope: '' }))} className={CAMPO}>
            <option value="PORCENTAJE">Porcentaje</option>
            <option value="MONTO_FIJO">Monto fijo</option>
          </select>
        </label>
        <label className={ETIQUETA}>
          {porcentaje ? 'Descuento (%)' : 'Descuento (C$)'}
          <input value={form.valor} onChange={cambiar('valor')} inputMode="decimal" className={CAMPO} />
        </label>
        {porcentaje && (
          <label className={ETIQUETA}>
            Tope (C$, opcional)
            <input value={form.tope} onChange={cambiar('tope')} inputMode="decimal" className={CAMPO} />
          </label>
        )}
        <label className={ETIQUETA}>
          Compra mínima (C$)
          <input value={form.minimo} onChange={cambiar('minimo')} inputMode="decimal" placeholder="0" className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          Empieza el
          <input type="date" value={form.empiezaEl} onChange={cambiar('empiezaEl')} className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          Vence el
          <input type="date" value={form.venceEl} onChange={cambiar('venceEl')} className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          Usos en total
          <input value={form.usos} onChange={cambiar('usos')} inputMode="numeric" className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          Usos por cliente
          <input value={form.porCliente} onChange={cambiar('porCliente')} inputMode="numeric" className={CAMPO} />
        </label>
        <div className="col-span-2 flex items-end justify-end lg:col-span-4">
          <button type="submit" disabled={enviando} className="rounded-md bg-marca-500 px-4 py-2 text-sm font-bold text-white transition hover:bg-marca-600 disabled:opacity-60">
            {enviando ? 'Creando…' : 'Crear cupón'}
          </button>
        </div>
        {errores.length > 0 && (
          <ul role="alert" className="col-span-2 list-inside list-disc rounded-md bg-peligro-50 px-4 py-3 text-sm font-semibold text-peligro-500 lg:col-span-4">
            {errores.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
      </form>

      {errorCarga && <p className="px-5 pt-4 text-sm font-semibold text-peligro-500">{errorCarga}</p>}
      {cupones === null ? (
        !errorCarga && <div className="m-5 h-24 animate-pulse rounded-md bg-tinta-100" aria-label="Cargando" />
      ) : cupones.length === 0 ? (
        <p className="px-5 py-6 text-sm text-tinta-500">Todavía no tienes cupones. Crea el primero con el formulario de arriba.</p>
      ) : (
        <ul className="divide-y divide-tinta-100">
          {cupones.map((c) => {
            const estado = estadoDelCupon(c);
            const avance = Math.min(100, Math.round((c.usos / c.limite_usos) * 100));
            return (
              <li key={c.id} aria-label={`Cupón ${c.codigo}`} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3.5">
                <div className="min-w-48 flex-1">
                  <p className="font-mono text-sm font-bold tracking-wide text-tinta-900">{c.codigo}</p>
                  <p className="text-sm text-tinta-700">{c.descripcion}</p>
                  <p className="text-xs text-tinta-500">
                    {textoDescuento(c)} · vence el {fechaCorta(c.vigente_hasta)}
                    {c.limite_por_cliente > 1 ? ` · ${c.limite_por_cliente} usos por cliente` : ' · 1 uso por cliente'}
                  </p>
                </div>
                <div className="w-40">
                  <p className="text-xs font-semibold tabular-nums text-tinta-700">
                    {c.usos} de {c.limite_usos} usos
                  </p>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-tinta-100" aria-hidden>
                    <div className="h-full rounded-full bg-marca-500" style={{ width: `${avance}%` }} />
                  </div>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONOS[estado.tono]}`}>{estado.texto}</span>
                {c.activo && (
                  <button type="button" onClick={() => void desactivar(c)} className="rounded-md px-2.5 py-1 text-xs font-semibold text-peligro-500 transition hover:bg-peligro-50">
                    Desactivar
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
