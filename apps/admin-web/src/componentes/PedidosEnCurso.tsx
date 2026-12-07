import { useCallback } from 'react';
import type { Api, EstadoPedido } from '../api';
import { formatearPrecio } from '../dinero';
import { useCarga } from '../usar-carga';
import { haceCuanto, idCorto } from '../visual';
import { Cargando, ErrorCarga, Seccion } from './Seccion';

const ETAPAS: Partial<Record<EstadoPedido, { texto: string; tono: string }>> = {
  CONFIRMADO: { texto: 'Pagado', tono: 'bg-info-50 text-info-500' },
  EN_PREPARACION: { texto: 'En preparación', tono: 'bg-aviso-50 text-aviso-500' },
  LISTO_PARA_RETIRO: { texto: 'Listo para retirar', tono: 'bg-marca-50 text-marca-700' },
  EN_CAMINO: { texto: 'En camino', tono: 'bg-exito-50 text-exito-500' },
};

export function PedidosEnCurso({ api, alVencer }: { api: Api; alVencer: () => void }) {
  // Los pedidos y los nombres de los comercios llegan juntos: el pedido solo trae el id del comercio.
  const cargar = useCallback(async () => {
    const [pedidos, comercios] = await Promise.all([api.pedidosEnCurso(), api.comercios()]);
    return { pedidos, nombres: new Map(comercios.map((c) => [c.id, c.nombre])) };
  }, [api]);
  const { datos, error } = useCarga(cargar, alVencer, { cadaMs: 10_000 });

  return (
    <Seccion id="pedidos" titulo="Pedidos en curso" detalle="Pagados y todavía sin entregar, en toda la plataforma.">
      <ErrorCarga mensaje={error} />
      {!datos ? (
        <Cargando />
      ) : datos.pedidos.length === 0 ? (
        <p className="text-sm text-tinta-500">No hay pedidos en curso ahora.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-tinta-500">
              <tr>
                <th className="py-2 pr-3">Pedido</th>
                <th className="py-2 pr-3">Comercio</th>
                <th className="py-2 pr-3">Etapa</th>
                <th className="py-2 pr-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tinta-100">
              {datos.pedidos.map((p) => {
                const etapa = ETAPAS[p.estado] ?? { texto: p.estado, tono: 'bg-tinta-100 text-tinta-700' };
                return (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3">
                      <span className="font-mono text-xs text-tinta-700">#{idCorto(p.id)}</span>
                      <span className="block text-xs text-tinta-500">{haceCuanto(p.creado_en)} · {p.direccion_entrega.calle}</span>
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-tinta-900">{datos.nombres.get(p.comercio_id) ?? `#${idCorto(p.comercio_id)}`}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${etapa.tono}`}>{etapa.texto}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">{formatearPrecio(p.total_centavos)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Seccion>
  );
}
