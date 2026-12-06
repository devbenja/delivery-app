import { useEffect, useState, type FormEvent } from 'react';
import { SesionVencida, type Api, type Producto } from '../api';
import { formatearPrecio, MONEDA, parsearPrecio, precioEditable } from '../dinero';

interface Props {
  api: Api;
  comercioId: string;
  alVencer: () => void;
}

const porNombre = (a: Producto, b: Producto) => a.nombre.localeCompare(b.nombre);

export function Productos({ api, comercioId, alVencer }: Props) {
  const [productos, setProductos] = useState<Producto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Corre una llamada al gateway y traduce sus errores a un mensaje en pantalla. Devuelve si salió bien. */
  async function intentar(accion: () => Promise<void>): Promise<boolean> {
    setError(null);
    try {
      await accion();
      return true;
    } catch (err) {
      if (err instanceof SesionVencida) alVencer();
      else setError(err instanceof Error ? err.message : 'Algo salió mal.');
      return false;
    }
  }

  useEffect(() => {
    let activo = true;
    api
      .menu(comercioId)
      .then((lista) => activo && setProductos(lista))
      .catch((err) => {
        if (!activo) return;
        if (err instanceof SesionVencida) return alVencer();
        setError('No se pudo cargar el menú.');
      });
    return () => {
      activo = false;
    };
    // alVencer no se incluye a propósito: solo importa al momento de fallar.
  }, [api, comercioId]);

  const reemplazar = (actualizado: Producto) =>
    setProductos((lista) => lista?.map((p) => (p.id === actualizado.id ? actualizado : p)) ?? null);

  const cambiarStock = (p: Producto, delta: number) =>
    intentar(async () => reemplazar(await api.actualizarProducto(p.id, { stock: p.stock + delta })));

  const cambiarPrecio = (p: Producto, texto: string) =>
    intentar(async () => {
      const precio_centavos = parsearPrecio(texto);
      if (precio_centavos === undefined) throw new Error(`Precio inválido para ${p.nombre}: usa un número como 12.50.`);
      reemplazar(await api.actualizarProducto(p.id, { precio_centavos }));
    });

  const quitar = (p: Producto) => {
    if (!window.confirm(`¿Quitar "${p.nombre}" del menú?`)) return;
    return intentar(async () => {
      await api.eliminarProducto(p.id);
      setProductos((lista) => lista?.filter((x) => x.id !== p.id) ?? null);
    });
  };

  const agregar = (nuevo: { nombre: string; precio_centavos: number; stock: number }) =>
    intentar(async () => {
      const creado = await api.crearProducto({ ...nuevo, moneda: MONEDA });
      setProductos((lista) => [...(lista ?? []), creado].sort(porNombre));
    });

  return (
    <section aria-labelledby="productos-titulo" className="rounded-2xl bg-white p-5 shadow">
      <h2 id="productos-titulo" className="mb-4 text-lg font-bold text-slate-800">
        Mis productos
      </h2>
      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {productos === null && !error && <p className="text-sm text-slate-500">Cargando…</p>}
      {productos?.length === 0 && <p className="text-sm text-slate-500">Todavía no tienes productos.</p>}
      {productos && productos.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-slate-500">
              <th className="py-2">Producto</th>
              <th>Precio</th>
              <th>Stock</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {productos.map((p) => (
              <FilaProducto
                key={p.id}
                producto={p}
                alCambiarStock={(delta) => void cambiarStock(p, delta)}
                alCambiarPrecio={(texto) => void cambiarPrecio(p, texto)}
                alQuitar={() => void quitar(p)}
              />
            ))}
          </tbody>
        </table>
      )}
      <FormularioNuevo alAgregar={agregar} alError={setError} />
    </section>
  );
}

interface FilaProps {
  producto: Producto;
  alCambiarStock: (delta: number) => void;
  alCambiarPrecio: (texto: string) => void;
  alQuitar: () => void;
}

function FilaProducto({ producto: p, alCambiarStock, alCambiarPrecio, alQuitar }: FilaProps) {
  const [precio, setPrecio] = useState(precioEditable(p.precio_centavos));
  // Si el precio cambia desde el servidor, el campo muestra el valor nuevo.
  useEffect(() => setPrecio(precioEditable(p.precio_centavos)), [p.precio_centavos]);

  const boton = 'h-7 w-7 rounded-full bg-slate-100 font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-40';
  return (
    <tr className="border-t border-slate-100">
      <td className="py-2 font-medium text-slate-800">
        {p.nombre}
        {!p.disponible && <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">Sin stock</span>}
      </td>
      <td>
        <div className="flex items-center gap-2">
          <span className="w-20">{formatearPrecio(p.precio_centavos)}</span>
          <input
            aria-label={`Precio de ${p.nombre}`}
            inputMode="decimal"
            value={precio}
            onChange={(e) => setPrecio(e.target.value)}
            className="w-20 rounded border border-slate-300 px-2 py-1"
          />
          <button
            aria-label={`Guardar precio de ${p.nombre}`}
            onClick={() => alCambiarPrecio(precio)}
            className="rounded bg-slate-100 px-2 py-1 text-xs hover:bg-slate-200"
          >
            Guardar
          </button>
        </div>
      </td>
      <td>
        <div className="flex items-center gap-2">
          <button aria-label={`Restar uno a ${p.nombre}`} disabled={p.stock === 0} onClick={() => alCambiarStock(-1)} className={boton}>
            −
          </button>
          <span aria-label={`Stock de ${p.nombre}`} className="w-8 text-center">
            {p.stock}
          </span>
          <button aria-label={`Sumar uno a ${p.nombre}`} onClick={() => alCambiarStock(1)} className={boton}>
            +
          </button>
        </div>
      </td>
      <td className="text-right">
        <button aria-label={`Quitar ${p.nombre}`} onClick={alQuitar} className="text-xs text-red-600 hover:underline">
          Quitar
        </button>
      </td>
    </tr>
  );
}

interface FormularioProps {
  alAgregar: (nuevo: { nombre: string; precio_centavos: number; stock: number }) => Promise<boolean>;
  alError: (mensaje: string) => void;
}

function FormularioNuevo({ alAgregar, alError }: FormularioProps) {
  const [nombre, setNombre] = useState('');
  const [precio, setPrecio] = useState('');
  const [stock, setStock] = useState('');

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const precio_centavos = parsearPrecio(precio);
    const unidades = Number(stock);
    if (precio_centavos === undefined) return alError('Precio inválido: usa un número como 12.50.');
    if (!Number.isInteger(unidades) || unidades < 0) return alError('El stock debe ser un número entero, 0 o más.');
    if (!(await alAgregar({ nombre: nombre.trim(), precio_centavos, stock: unidades }))) return;
    setNombre('');
    setPrecio('');
    setStock('');
  }

  const campo = 'flex flex-col gap-1 text-xs font-medium text-slate-600';
  const entrada = 'rounded border border-slate-300 px-2 py-1 text-sm';
  return (
    <form onSubmit={enviar} className="mt-5 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4">
      <label className={campo}>
        Nombre
        <input required maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} className={entrada} />
      </label>
      <label className={campo}>
        Precio
        <input required inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} className={`${entrada} w-24`} />
      </label>
      <label className={campo}>
        Stock inicial
        <input required inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} className={`${entrada} w-20`} />
      </label>
      <button type="submit" className="rounded-lg bg-orange-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-orange-700">
        Agregar
      </button>
    </form>
  );
}
