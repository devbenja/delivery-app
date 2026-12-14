// La libreta de direcciones (Fase 25): elegir a dónde va el pedido, agregar, corregir y borrar.
// Se abre desde el inicio, desde Cuenta y desde el carrito (sin perder lo que ya se eligió).
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ErrorApi, SesionVencida, type crearApi, type DireccionGuardada } from './api';
import { aBorrador, aGuardar, borradorNuevo, CENTRO_DE_MANAGUA, enManagua, errorDelBorrador, NOMBRES_SUGERIDOS, redondear, type Borrador } from './direcciones';
import MapaElegir from './MapaElegir';
import { BotonIcono, Icono, IconoEnCirculo, Pantalla, Pie, useAtras, useMargenes, type NombreIcono } from './pantalla';
import type { Punto } from './seguimiento-socket';
import { color, espacio, radio, texto } from './tema';
import { miUbicacion } from './ubicacion';
import { Boton, Campo, e, Mensaje, Tarjeta } from './ui';

type Api = ReturnType<typeof crearApi>;

/** La libreta en la app. `lista` es null mientras carga; la elegida es siempre la predeterminada del servidor. */
export interface Libreta {
  lista: DireccionGuardada[] | null;
  elegida: DireccionGuardada | null;
  error: string | null;
  recargar: () => Promise<void>;
  guardar: (b: Borrador) => Promise<void>;
  borrar: (id: string) => Promise<void>;
  elegir: (id: string) => Promise<void>;
}

export function useLibreta(api: Api, alVencer: () => void): Libreta {
  const [lista, setLista] = useState<DireccionGuardada[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recargar = useCallback(async () => {
    try {
      setLista(await api.direcciones());
      setError(null);
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      setError('No se pudieron cargar tus direcciones.');
    }
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void recargar();
  }, [recargar]);

  /** Hace el cambio y vuelve a leer la libreta: cuál queda predeterminada lo decide el servidor. */
  async function cambiar(paso: () => Promise<unknown>) {
    try {
      await paso();
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      throw err;
    }
    await recargar();
  }

  return {
    lista,
    elegida: lista?.find((d) => d.predeterminada) ?? null,
    error,
    recargar,
    guardar: (b) => cambiar(() => (b.id ? api.cambiarDireccion(b.id, aGuardar(b)) : api.guardarDireccion(aGuardar(b)))),
    borrar: (id) => cambiar(() => api.borrarDireccion(id)),
    elegir: (id) => cambiar(() => api.elegirDireccion(id)),
  };
}

const iconoDe = (nombre: string): NombreIcono => (nombre === 'Casa' ? 'home' : nombre === 'Trabajo' ? 'briefcase' : 'location');
const mensajeDe = (err: unknown) => (err instanceof ErrorApi ? err.message : 'No se pudo conectar con el servidor.');

/** `alListo`: se eligió una dirección (o se agregó una nueva, que queda elegida). */
export function Direcciones({ libreta, alVolver, alListo }: { libreta: Libreta; alVolver: () => void; alListo: () => void }) {
  const [edicion, setEdicion] = useState<{ paso: 'mapa' | 'datos'; borrador: Borrador } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Atrás, por pasos. Nueva: datos → mapa → lista. Corregir: mapa → datos → lista. */
  function retroceder() {
    setError(null);
    setEdicion((ed) => {
      if (!ed) return null;
      const nueva = ed.borrador.id === null;
      if (ed.paso === 'datos') return nueva ? { ...ed, paso: 'mapa' } : null;
      return nueva ? null : { ...ed, paso: 'datos' };
    });
  }
  useAtras(edicion ? retroceder : null);

  async function hacer(paso: () => Promise<void>, despues: () => void) {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    try {
      await paso();
      despues();
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setOcupado(false);
    }
  }

  if (edicion?.paso === 'mapa') {
    return <ElegirPunto inicio={edicion.borrador.punto} alVolver={retroceder} alElegir={(punto) => setEdicion({ paso: 'datos', borrador: { ...edicion.borrador, punto } })} />;
  }

  if (edicion) {
    const { borrador } = edicion;
    const cambiar = (c: Partial<Borrador>) => setEdicion({ ...edicion, borrador: { ...borrador, ...c } });
    const esSugerido = (NOMBRES_SUGERIDOS as readonly string[]).includes(borrador.nombre);
    const guardar = () => {
      const falta = errorDelBorrador(borrador);
      if (falta) return setError(falta);
      void hacer(
        () => libreta.guardar(borrador),
        () => {
          setEdicion(null);
          if (borrador.id === null) alListo();
        },
      );
    };
    return (
      <Pantalla titulo={borrador.id ? 'Corregir dirección' : 'Dirección nueva'} alVolver={retroceder} pie={<Boton texto={ocupado ? 'Guardando…' : 'Guardar dirección'} alTocar={guardar} deshabilitado={ocupado} />}>
        <Pressable onPress={() => setEdicion({ ...edicion, paso: 'mapa' })} accessibilityRole="button" style={({ pressed }) => [d.punto, pressed && { opacity: 0.75 }]}>
          <IconoEnCirculo nombre="map" />
          <View style={{ flex: 1 }}>
            <Text style={[texto.cuerpo, { fontWeight: '700', color: color.tinta900 }]}>Punto marcado en el mapa</Text>
            <Text style={texto.pequeno}>Toca para moverlo</Text>
          </View>
          <Icono nombre="chevron-forward" tamano={18} tinta={color.tinta500} />
        </Pressable>

        <View style={{ gap: espacio.sm }}>
          <Text style={e.etiquetaCampo}>¿Cómo la llamas?</Text>
          <View style={{ flexDirection: 'row', gap: espacio.sm }}>
            {[...NOMBRES_SUGERIDOS, 'Otra'].map((n) => {
              const activo = n === 'Otra' ? !esSugerido : borrador.nombre === n;
              return (
                <Pressable
                  key={n}
                  onPress={() => cambiar({ nombre: n === 'Otra' ? (esSugerido ? '' : borrador.nombre) : n })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: activo }}
                  style={[d.ficha, activo && d.activa]}
                >
                  <Icono nombre={iconoDe(n)} tamano={18} tinta={activo ? color.marca600 : color.tinta500} />
                  <Text style={[texto.cuerpo, { color: color.tinta900, fontWeight: activo ? '700' : '500' }]}>{n}</Text>
                </Pressable>
              );
            })}
          </View>
          {!esSugerido && <Campo value={borrador.nombre} onChangeText={(nombre) => cambiar({ nombre })} maxLength={40} placeholder="ej. Casa de mi mamá" accessibilityLabel="Nombre de la dirección" />}
        </View>

        <Campo etiqueta="Barrio o calle" value={borrador.calle} onChangeText={(calle) => cambiar({ calle })} maxLength={200} placeholder="ej. Altamira" accessibilityLabel="Barrio o calle" />
        <View style={{ gap: 6 }}>
          <Campo
            etiqueta="Cómo llegar"
            value={borrador.referencia}
            onChangeText={(referencia) => cambiar({ referencia })}
            maxLength={200}
            multiline
            placeholder="ej. del semáforo, 2 c. al lago, portón verde"
            accessibilityLabel="Cómo llegar"
            style={{ minHeight: 76, textAlignVertical: 'top' }}
          />
          <Text style={texto.pequeno}>Tu repartidor lo lee junto al mapa.</Text>
        </View>
        {error && <Mensaje texto={error} />}
      </Pantalla>
    );
  }

  const { lista } = libreta;
  return (
    <Pantalla
      titulo="¿A dónde lo llevamos?"
      alVolver={alVolver}
      pie={<Boton texto="Agregar dirección" icono="add" alTocar={() => setEdicion({ paso: 'mapa', borrador: borradorNuevo(lista ?? []) })} deshabilitado={!lista || ocupado} />}
    >
      {error && <Mensaje texto={error} />}
      {libreta.error && (
        <>
          <Mensaje texto={libreta.error} />
          <Boton texto="Reintentar" variante="secundario" alTocar={() => void libreta.recargar()} />
        </>
      )}
      {!lista && !libreta.error && <Text style={texto.pequeno}>Cargando tus direcciones…</Text>}
      {lista?.length === 0 && (
        <Tarjeta estilo={{ alignItems: 'center', paddingVertical: espacio.xxxl }}>
          <IconoEnCirculo nombre="location-outline" tamano={72} />
          <Text style={texto.tituloMd}>Todavía no tienes direcciones</Text>
          <Text style={[texto.pequeno, { textAlign: 'center', maxWidth: 280 }]}>Marca tu puerta en el mapa una vez y úsala en todos tus pedidos.</Text>
        </Tarjeta>
      )}
      {lista?.map((dir) => (
        <FilaDireccion
          key={dir.id}
          direccion={dir}
          ocupado={ocupado}
          alElegir={() => (dir.predeterminada ? alListo() : void hacer(() => libreta.elegir(dir.id), alListo))}
          alCorregir={() => setEdicion({ paso: 'datos', borrador: aBorrador(dir) })}
          alBorrar={() => void hacer(() => libreta.borrar(dir.id), () => undefined)}
        />
      ))}
    </Pantalla>
  );
}

function FilaDireccion({ direccion: dir, ocupado, alElegir, alCorregir, alBorrar }: { direccion: DireccionGuardada; ocupado: boolean; alElegir: () => void; alCorregir: () => void; alBorrar: () => void }) {
  /** Borrar pide un segundo toque: el botón está cerca de "Corregir". */
  const [confirmando, setConfirmando] = useState(false);
  return (
    <View style={[d.fila, dir.predeterminada && d.activa]}>
      <Pressable
        onPress={alElegir}
        disabled={ocupado}
        accessibilityRole="radio"
        accessibilityState={{ selected: dir.predeterminada }}
        aria-label={`Entregar en ${dir.nombre}, ${dir.calle}`}
        style={({ pressed }) => [e.fila, { padding: espacio.lg, paddingBottom: espacio.sm }, pressed && { opacity: 0.7 }]}
      >
        <Icono nombre={iconoDe(dir.nombre)} tamano={22} tinta={dir.predeterminada ? color.marca500 : color.tinta500} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={texto.tituloMd}>{dir.nombre}</Text>
          <Text style={texto.cuerpo}>{dir.calle}</Text>
          {dir.referencia && <Text style={texto.pequeno}>{dir.referencia}</Text>}
        </View>
        {dir.predeterminada && <Icono nombre="checkmark-circle" tamano={24} tinta={color.marca500} />}
      </Pressable>
      <View style={d.acciones}>
        {confirmando ? (
          <>
            <Text style={[texto.pequeno, { flex: 1 }]}>¿Borrar {dir.nombre}?</Text>
            <Boton texto="No" variante="secundario" chico alTocar={() => setConfirmando(false)} />
            <Boton texto="Sí, borrar" variante="peligro" chico alTocar={alBorrar} deshabilitado={ocupado} />
          </>
        ) : (
          <>
            <Boton texto="Corregir" etiqueta={`Corregir ${dir.nombre}`} icono="create-outline" variante="fantasma" chico alTocar={alCorregir} deshabilitado={ocupado} />
            <Boton texto="Borrar" etiqueta={`Borrar ${dir.nombre}`} icono="trash-outline" variante="fantasma" chico alTocar={() => setConfirmando(true)} deshabilitado={ocupado} />
          </>
        )}
      </View>
    </View>
  );
}

function ElegirPunto({ inicio, alElegir, alVolver }: { inicio: Punto | null; alElegir: (p: Punto) => void; alVolver: () => void }) {
  const margen = useMargenes();
  /** El centro del mapa, o null mientras carga o se mueve: no se puede confirmar un punto que está cambiando. */
  const [punto, setPunto] = useState<Punto | null>(null);
  const [irA, setIrA] = useState<Punto | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function usarGps() {
    setBuscando(true);
    setError(null);
    const u = await miUbicacion();
    if (u.ok) setIrA(u.punto);
    else setError(u.mensaje);
    setBuscando(false);
  }

  return (
    <View style={{ flex: 1, backgroundColor: color.tinta100 }}>
      <View style={{ flex: 1 }}>
        <MapaElegir inicio={inicio ?? CENTRO_DE_MANAGUA} irA={irA} alMensaje={(m) => setPunto(m.tipo === 'punto' ? redondear(m.punto) : null)} />
        <View style={[d.velo, { height: margen.top }]} pointerEvents="none" />
        <View style={{ position: 'absolute', left: espacio.lg, top: margen.top + espacio.sm }}>
          <BotonIcono icono="arrow-back" etiqueta="Volver" alTocar={alVolver} flotante />
        </View>
      </View>
      <Pie>
        <Text style={texto.tituloMd}>Mueve el mapa hasta tu puerta</Text>
        {error && <Mensaje texto={error} tono="aviso" />}
        {punto && !enManagua(punto) && <Mensaje texto="Ese punto está fuera de Managua: quizás nadie pueda llevarte el pedido." tono="aviso" />}
        <Boton texto={buscando ? 'Buscándote…' : 'Usar mi ubicación'} icono="locate" variante="secundario" alTocar={() => void usarGps()} deshabilitado={buscando} />
        <Boton texto="Confirmar este punto" alTocar={() => punto && alElegir(punto)} deshabilitado={!punto} />
      </Pie>
    </View>
  );
}

const d = StyleSheet.create({
  punto: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, backgroundColor: color.blanco, borderRadius: radio.lg, borderWidth: 1, borderColor: color.tinta200, padding: espacio.lg },
  ficha: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: espacio.md, borderRadius: radio.full, borderWidth: 1.5, borderColor: color.tinta200, backgroundColor: color.blanco },
  activa: { borderColor: color.marca500, backgroundColor: color.marca50 },
  fila: { backgroundColor: color.blanco, borderRadius: radio.lg, borderWidth: 1.5, borderColor: color.tinta200, overflow: 'hidden' },
  acciones: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: espacio.sm, paddingRight: espacio.sm, paddingBottom: espacio.sm, paddingLeft: espacio.lg },
  velo: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: 'rgba(255,255,255,0.85)' },
});
