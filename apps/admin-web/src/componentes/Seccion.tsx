import type { ReactNode } from 'react';

/** El marco de cada sección: una región con título (los tests y los lectores de pantalla la encuentran por nombre). */
export function Seccion({ id, titulo, detalle, children, acciones }: { id: string; titulo: string; detalle?: string; children: ReactNode; acciones?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-titulo`} className="scroll-mt-24 rounded-lg border border-tinta-200 bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={`${id}-titulo`} className="text-lg font-extrabold tracking-tight text-tinta-900">
            {titulo}
          </h2>
          {detalle && <p className="mt-0.5 text-sm text-tinta-500">{detalle}</p>}
        </div>
        {acciones}
      </div>
      {children}
    </section>
  );
}

export const Cargando = () => <p className="h-6 w-40 animate-pulse rounded-sm bg-tinta-100" aria-label="Cargando" />;

export function ErrorCarga({ mensaje }: { mensaje: string | null }) {
  return mensaje ? <p className="mb-3 text-sm font-semibold text-peligro-500">{mensaje}</p> : null;
}
