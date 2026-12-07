import type { Api } from '../api';
import { formatearPrecio } from '../dinero';
import { useCarga } from '../usar-carga';
import { Cargando, ErrorCarga, Seccion } from './Seccion';

const MOTIVOS: Record<string, string> = {
  SIN_STOCK: 'Sin stock',
  PRODUCTO_NO_ENCONTRADO: 'Producto no encontrado',
  PRECIO_DISTINTO: 'Precio distinto',
  COMERCIO_CERRADO: 'Comercio cerrado',
  CANCELADO_POR_CLIENTE: 'Cancelado por el cliente',
  PAGO_VENCIDO: 'Pago vencido',
  RECHAZADO_POR_COMERCIO: 'Rechazado por el comercio',
};

export function Metricas({ api, alVencer }: { api: Api; alVencer: () => void }) {
  const { datos: m, error } = useCarga(() => api.metricas(), alVencer, { cadaMs: 30_000 });
  const motivos = m ? Object.entries(m.cancelados_por_motivo).map(([k, n]) => `${MOTIVOS[k] ?? k}: ${n}`) : [];

  return (
    <Seccion id="metricas" titulo="Métricas del día" detalle={m ? `Pedidos creados hoy en Managua (${m.fecha}). Se actualiza cada 30 segundos.` : undefined}>
      <ErrorCarga mensaje={error} />
      {!m ? (
        <Cargando />
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
          <Tarjeta titulo="Facturado" valor={formatearPrecio(m.facturado_centavos)} detalle={`${formatearPrecio(m.envio_centavos)} de envíos`} destacado />
          <Tarjeta titulo="Ticket promedio" valor={formatearPrecio(m.ticket_promedio_centavos)} detalle="Por pedido entregado" />
          <Tarjeta titulo="Creados" valor={m.creados} detalle={`${m.esperando_pago} esperando pago`} />
          <Tarjeta titulo="En curso" valor={m.en_curso} detalle="Pagados, sin entregar" />
          <Tarjeta titulo="Entregados" valor={m.entregados} detalle="Hoy" />
          <Tarjeta titulo="Cancelados" valor={m.cancelados} detalle={motivos.length ? motivos.join(' · ') : 'Ninguno'} />
        </div>
      )}
    </Seccion>
  );
}

function Tarjeta({ titulo, valor, detalle, destacado = false }: { titulo: string; valor: number | string; detalle: string; destacado?: boolean }) {
  return (
    <article aria-label={titulo} className={`rounded-md border p-4 ${destacado ? 'border-marca-100 bg-marca-50' : 'border-tinta-200'}`}>
      <p className="text-sm font-semibold text-tinta-500">{titulo}</p>
      <p className="mt-1 text-2xl font-extrabold tabular-nums tracking-tight text-tinta-900">{typeof valor === 'number' ? valor.toLocaleString('es-NI') : valor}</p>
      <p className="mt-1 text-xs font-medium text-tinta-500">{detalle}</p>
    </article>
  );
}
