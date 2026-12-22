import { useEffect, useState, type FormEvent } from 'react';
import { SesionVencida, type Api, type Producto } from '../api';
import { formatearPrecio, MONEDA, parsearPrecio, precioEditable } from '../dinero';
import { iconoProducto, POCO_STOCK, tonoDe } from '../visual';
import { subirFoto } from '../fotos';
import { IconoAlerta, IconoBasura, IconoBuscar, IconoCamara, IconoCerrar, IconoMas, IconoMenos, IconoMenu } from './Iconos';

interface Props {
  api: Api;
  comercioId: string;
  alVencer: () => void;
  /** El menú cambió (cargó, se editó, se agregó o quitó algo): para el resumen del panel. */
  alCambiar?: (productos: Producto[]) => void;
}

type Filtro = 'todos' | 'disponibles' | 'agotados';

const porNombre = (a: Producto, b: Producto) => a.nombre.localeCompare(b.nombre);

const normalizar = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export function Productos({ api, comercioId, alVencer, alCambiar }: Props) {
  const [productos, setProductos] = useState<Producto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  /** Los productos cuya foto se está subiendo o quitando. */
  const [conFotoEnCurso, setConFotoEnCurso] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (productos) alCambiar?.(productos);
  }, [productos, alCambiar]);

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

  /** Cambiar o quitar la foto (Fase 18). Al terminar, se vuelve a leer el producto con su foto nueva. */
  async function conFoto(p: Producto, accion: () => Promise<void>) {
    setConFotoEnCurso((s) => new Set(s).add(p.id));
    await intentar(async () => {
      await accion();
      const actualizado = (await api.menu(comercioId)).find((x) => x.id === p.id);
      if (actualizado) reemplazar(actualizado);
    });
    setConFotoEnCurso((s) => {
      const n = new Set(s);
      n.delete(p.id);
      return n;
    });
  }
  const cambiarFoto = (p: Producto, archivo: File) => conFoto(p, () => subirFoto(api, { producto: p.id }, archivo));
  const quitarFoto = (p: Producto) => conFoto(p, () => api.quitarFotoProducto(p.id));

  const agregar = (nuevo: { nombre: string; precio_centavos: number; stock: number }) =>
    intentar(async () => {
      const creado = await api.crearProducto({ ...nuevo, moneda: MONEDA });
      setProductos((lista) => [...(lista ?? []), creado].sort(porNombre));
    });

  const texto = normalizar(busqueda.trim());
  const visibles = (productos ?? []).filter(
    (p) =>
      (filtro === 'todos' || (filtro === 'disponibles' ? p.stock > 0 : p.stock === 0)) && (!texto || normalizar(p.nombre).includes(texto)),
  );
  const cuenta = (f: Filtro) => (productos ?? []).filter((p) => f === 'todos' || (f === 'disponibles' ? p.stock > 0 : p.stock === 0)).length;

  return (
    <section aria-labelledby="productos-titulo" className="overflow-hidden rounded-lg border border-tinta-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-tinta-200 px-5 py-4">
        <div>
          <h2 id="productos-titulo" className="text-lg font-bold text-tinta-900">
            Mis productos
          </h2>
          <p className="text-sm text-tinta-500">Precio y stock se ven al instante en la app del cliente.</p>
        </div>
        <label className="relative w-full sm:w-64">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-tinta-500">
            <IconoBuscar tamano={17} />
          </span>
          <input
            type="search"
            aria-label="Buscar producto"
            placeholder="Buscar producto…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            className="w-full rounded-sm border border-tinta-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-marca-500 focus:outline-none focus:ring-4 focus:ring-marca-100"
          />
        </label>
      </div>

      <div role="group" aria-label="Filtrar productos" className="flex gap-1 overflow-x-auto border-b border-tinta-200 px-5 pt-3">
        {(
          [
            ['todos', 'Todos'],
            ['disponibles', 'Disponibles'],
            ['agotados', 'Agotados'],
          ] as const
        ).map(([valor, nombre]) => (
          <button
            key={valor}
            onClick={() => setFiltro(valor)}
            aria-pressed={filtro === valor}
            className={`-mb-px flex items-center gap-2 border-b-2 px-3 pb-3 text-sm font-semibold transition ${
              filtro === valor ? 'border-marca-500 text-tinta-900' : 'border-transparent text-tinta-500 hover:text-tinta-900'
            }`}
          >
            {nombre}
            <span className={`rounded-full px-1.5 text-xs tabular-nums ${filtro === valor ? 'bg-marca-50 text-marca-700' : 'bg-tinta-100 text-tinta-500'}`}>
              {cuenta(valor)}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-sm bg-peligro-50 px-3 py-2.5 text-sm font-medium text-peligro-500">
          <IconoAlerta tamano={17} className="mt-px shrink-0" />
          {error}
        </p>
      )}

      {productos === null && !error && (
        <div className="flex flex-col gap-3 p-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-md bg-tinta-100" />
          ))}
        </div>
      )}

      {productos?.length === 0 && (
        <div className="flex flex-col items-center px-6 py-12 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-marca-50 text-marca-500">
            <IconoMenu tamano={26} />
          </span>
          <p className="mt-4 font-bold text-tinta-900">Todavía no tienes productos.</p>
          <p className="mt-1 text-sm text-tinta-500">Agrega el primero con el formulario de abajo.</p>
        </div>
      )}

      {productos && productos.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="bg-fondo text-left text-[11px] font-bold uppercase tracking-wider text-tinta-500">
                <th className="py-3 pl-5 pr-3">Producto</th>
                <th className="px-3 py-3">Estado</th>
                <th className="px-3 py-3">Precio</th>
                <th className="px-3 py-3">Stock</th>
                <th className="py-3 pl-3 pr-5">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tinta-200">
              {visibles.map((p) => (
                <FilaProducto
                  key={p.id}
                  producto={p}
                  alCambiarStock={(delta) => void cambiarStock(p, delta)}
                  alCambiarPrecio={(texto) => void cambiarPrecio(p, texto)}
                  alQuitar={() => void quitar(p)}
                  subiendoFoto={conFotoEnCurso.has(p.id)}
                  alCambiarFoto={(archivo) => void cambiarFoto(p, archivo)}
                  alQuitarFoto={() => void quitarFoto(p)}
                />
              ))}
            </tbody>
          </table>
          {visibles.length === 0 && <p className="px-5 py-10 text-center text-sm text-tinta-500">Ningún producto coincide con la búsqueda.</p>}
        </div>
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
  subiendoFoto: boolean;
  alCambiarFoto: (archivo: File) => void;
  alQuitarFoto: () => void;
}

function FilaProducto({ producto: p, alCambiarStock, alCambiarPrecio, alQuitar, subiendoFoto, alCambiarFoto, alQuitarFoto }: FilaProps) {
  const [precio, setPrecio] = useState(precioEditable(p.precio_centavos));
  // Si el precio cambia desde el servidor, el campo muestra el valor nuevo. Se compara al dibujar y no en
  // un useEffect: el efecto corre también al aparecer la fila, un instante después, y podía pisar lo que
  // el comercio ya había empezado a escribir ("12.5013.75").
  const [precioDelServidor, setPrecioDelServidor] = useState(p.precio_centavos);
  if (precioDelServidor !== p.precio_centavos) {
    setPrecioDelServidor(p.precio_centavos);
    setPrecio(precioEditable(p.precio_centavos));
  }
  const cambiado = precio !== precioEditable(p.precio_centavos);
  const poco = p.stock > 0 && p.stock <= POCO_STOCK;

  const paso =
    'grid h-8 w-8 place-items-center rounded-full text-tinta-700 transition hover:bg-white hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:shadow-none';
  return (
    <tr className="transition hover:bg-fondo/70">
      <td className="min-w-52 py-3 pl-5 pr-3">
        <div className="flex items-center gap-3">
          <MiniaturaEditable producto={p} subiendo={subiendoFoto} alElegir={alCambiarFoto} alQuitar={alQuitarFoto} />
          <span className="font-semibold text-tinta-900">{p.nombre}</span>
        </div>
      </td>
      <td className="px-3 py-3">
        {p.disponible ? (
          <span
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${
              poco ? 'bg-aviso-50 text-aviso-500' : 'bg-exito-50 text-exito-500'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${poco ? 'bg-aviso-500' : 'bg-exito-500'}`} />
            {poco ? 'Poco stock' : 'Disponible'}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-tinta-100 px-2.5 py-1 text-xs font-bold text-tinta-500">
            <span className="h-1.5 w-1.5 rounded-full bg-tinta-500" />
            Sin stock
          </span>
        )}
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-col gap-1.5">
          <span className="font-bold tabular-nums text-tinta-900">{formatearPrecio(p.precio_centavos)}</span>
          <div className="flex items-center gap-1.5">
            <span className="flex items-center rounded-sm border border-tinta-300 bg-white focus-within:border-marca-500 focus-within:ring-4 focus-within:ring-marca-100">
              <span className="pl-2 text-xs font-semibold text-tinta-500">C$</span>
              <input
                aria-label={`Precio de ${p.nombre}`}
                inputMode="decimal"
                value={precio}
                onChange={(e) => setPrecio(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && alCambiarPrecio(precio)}
                className="w-20 bg-transparent px-1.5 py-1 text-sm tabular-nums focus:outline-none"
              />
            </span>
            <button
              aria-label={`Guardar precio de ${p.nombre}`}
              onClick={() => alCambiarPrecio(precio)}
              className={`rounded-sm px-2.5 py-1 text-xs font-bold transition ${
                cambiado ? 'bg-marca-500 text-white hover:bg-marca-600' : 'bg-tinta-100 text-tinta-500 hover:bg-tinta-200'
              }`}
            >
              Guardar
            </button>
          </div>
        </div>
      </td>
      <td className="px-3 py-3">
        <div className={`inline-flex items-center gap-1 rounded-full p-1 ${poco ? 'bg-aviso-50' : 'bg-tinta-100'}`}>
          <button aria-label={`Restar uno a ${p.nombre}`} disabled={p.stock === 0} onClick={() => alCambiarStock(-1)} className={paso}>
            <IconoMenos tamano={16} />
          </button>
          <span aria-label={`Stock de ${p.nombre}`} className={`w-8 text-center font-bold tabular-nums ${poco ? 'text-aviso-500' : 'text-tinta-900'}`}>
            {p.stock}
          </span>
          <button aria-label={`Sumar uno a ${p.nombre}`} onClick={() => alCambiarStock(1)} className={paso}>
            <IconoMas tamano={16} />
          </button>
        </div>
      </td>
      <td className="py-3 pl-3 pr-5 text-right">
        <button
          aria-label={`Quitar ${p.nombre}`}
          title="Quitar del menú"
          onClick={alQuitar}
          className="grid h-9 w-9 place-items-center rounded-md text-tinta-500 transition hover:bg-peligro-50 hover:text-peligro-500"
        >
          <IconoBasura tamano={18} />
        </button>
      </td>
    </tr>
  );
}

/**
 * La foto del producto (o su ícono si no tiene). Tocarla abre el selector de archivos: la foto se achica en el
 * navegador y se sube directo al almacenamiento (Fase 18).
 */
function MiniaturaEditable({ producto: p, subiendo, alElegir, alQuitar }: { producto: Producto; subiendo: boolean; alElegir: (archivo: File) => void; alQuitar: () => void }) {
  return (
    <div className="group relative shrink-0">
      <label
        title={p.foto ? 'Cambiar la foto' : 'Agregar una foto'}
        className={`relative grid h-11 w-11 cursor-pointer place-items-center overflow-hidden rounded-md text-2xl focus-within:ring-4 focus-within:ring-marca-100 ${subiendo ? 'animate-pulse' : ''}`}
        style={{ backgroundColor: tonoDe(p.nombre) }}
      >
        {p.foto ? <img src={p.foto.miniatura_url} alt={`Foto de ${p.nombre}`} loading="lazy" className="h-full w-full object-cover" /> : <span aria-hidden="true">{iconoProducto(p.nombre)}</span>}
        <span className="absolute inset-0 grid place-items-center bg-tinta-900/45 text-white opacity-0 transition group-hover:opacity-100" aria-hidden="true">
          <IconoCamara tamano={18} />
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label={`${p.foto ? 'Cambiar' : 'Agregar'} la foto de ${p.nombre}`}
          disabled={subiendo}
          className="sr-only"
          onChange={(e) => {
            const archivo = e.target.files?.[0];
            e.target.value = ''; // así se puede volver a elegir el mismo archivo
            if (archivo) alElegir(archivo);
          }}
        />
      </label>
      {p.foto && !subiendo && (
        <button
          type="button"
          aria-label={`Quitar la foto de ${p.nombre}`}
          title="Quitar la foto"
          onClick={alQuitar}
          className="absolute -right-1.5 -top-1.5 hidden h-5 w-5 place-items-center rounded-full bg-white text-tinta-700 shadow-sm ring-1 ring-tinta-200 hover:text-peligro-500 group-hover:grid focus:grid"
        >
          <IconoCerrar tamano={12} />
        </button>
      )}
    </div>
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

  const campo = 'flex flex-col gap-1.5 text-xs font-bold uppercase tracking-wider text-tinta-500';
  const entrada =
    'rounded-sm border border-tinta-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-tinta-900 focus:border-marca-500 focus:outline-none focus:ring-4 focus:ring-marca-100';
  return (
    <form onSubmit={enviar} className="border-t border-tinta-200 bg-fondo px-5 py-5">
      <p className="mb-3 flex items-center gap-2 text-sm font-bold text-tinta-900">
        <span className="grid h-6 w-6 place-items-center rounded-full bg-marca-500 text-white">
          <IconoMas tamano={14} />
        </span>
        Nuevo producto
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className={`${campo} min-w-48 flex-1`}>
          Nombre
          <input required maxLength={120} placeholder="ej. Vigorón" value={nombre} onChange={(e) => setNombre(e.target.value)} className={entrada} />
        </label>
        <label className={campo}>
          Precio
          <input required inputMode="decimal" placeholder="0.00" value={precio} onChange={(e) => setPrecio(e.target.value)} className={`${entrada} w-28`} />
        </label>
        <label className={campo}>
          Stock inicial
          <input required inputMode="numeric" placeholder="0" value={stock} onChange={(e) => setStock(e.target.value)} className={`${entrada} w-24`} />
        </label>
        <button type="submit" className="rounded-md bg-marca-500 px-5 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-marca-600">
          Agregar
        </button>
      </div>
    </form>
  );
}
