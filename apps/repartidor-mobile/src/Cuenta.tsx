// La pestaña "Cuenta": quién eres, qué avisos suenan, la ubicación simulada y cerrar la sesión.
import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { SesionVencida, type crearApi } from './api';
import { Grupo, Opcion, Pantalla } from './pantalla';
import type { EstadoAvisos, PreferenciaDeAviso } from './push';
import { color, espacio, radio, texto } from './tema';
import { Mensaje } from './ui';

type Api = ReturnType<typeof crearApi>;

const POR_QUE_NO: Record<Exclude<EstadoAvisos['estado'], 'activos'>, string> = {
  'sin-permiso': 'Sin permiso para avisos: actívalo en Ajustes → Notificaciones.',
  'no-disponible': 'Este dispositivo no recibe avisos (por ejemplo, en el navegador). Las preferencias igual se guardan.',
};

export function Cuenta({
  nombre,
  api,
  avisos,
  simulado,
  alSimular,
  alSalir,
  alCerrarTodas,
  alVencer,
}: {
  nombre: string;
  api: Api;
  avisos: EstadoAvisos | null;
  simulado: boolean;
  alSimular: (v: boolean) => void;
  alSalir: () => void;
  alCerrarTodas: () => void;
  alVencer: () => void;
}) {
  return (
    <Pantalla titulo="Mi cuenta" conPestanas>
      <View style={c.perfil}>
        <View style={c.avatar} aria-hidden>
          <Text style={c.avatarTexto}>{iniciales(nombre)}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={texto.tituloLg} numberOfLines={2}>
            {nombre}
          </Text>
          <Text style={texto.pequeno}>Repartidor · Managua, Nicaragua</Text>
        </View>
      </View>

      <GrupoDeAvisos api={api} estado={avisos} alVencer={alVencer} />

      <Grupo titulo="Para probar">
        <Opcion
          primera
          icono="flask-outline"
          titulo="Ubicación simulada"
          detalle="Sin GPS: la moto avanza sola hacia el comercio y después hacia el cliente."
          control={<Switch value={simulado} onValueChange={alSimular} accessibilityLabel="Ubicación simulada" trackColor={{ false: color.tinta300, true: color.aviso500 }} thumbColor={color.blanco} />}
        />
      </Grupo>

      <Grupo titulo="Sesión">
        <Opcion primera icono="log-out-outline" titulo="Salir" detalle="Cierra la sesión en este celular" alTocar={alSalir} />
        <Opcion icono="shield-outline" titulo="Cerrar sesión en todos los dispositivos" detalle="Si perdiste el teléfono o entraste en uno ajeno" alTocar={alCerrarTodas} peligro />
      </Grupo>
    </Pantalla>
  );
}

export function iniciales(nombre: string): string {
  const letras = nombre
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
  return letras || '?';
}

/** (Fase 19) Qué avisos suenan en el celular. La bandeja de notificaciones los guarda igual. */
function GrupoDeAvisos({ api, estado, alVencer }: { api: Api; estado: EstadoAvisos | null; alVencer: () => void }) {
  const [lista, setLista] = useState<PreferenciaDeAviso[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fallar = (err: unknown, mensaje: string) => (err instanceof SesionVencida ? alVencer() : setError(mensaje));

  useEffect(() => {
    let vivo = true;
    api
      .preferenciasDeAvisos()
      .then((l) => vivo && setLista(l))
      .catch((err) => vivo && fallar(err, 'No se pudieron leer tus avisos.'));
    return () => {
      vivo = false;
    };
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cambiar(tipo: string, activa: boolean) {
    setError(null);
    const antes = lista;
    setLista((l) => l?.map((p) => (p.tipo === tipo ? { ...p, activa } : p)) ?? l);
    try {
      setLista(await api.cambiarPreferenciasDeAvisos({ [tipo]: activa }));
    } catch (err) {
      setLista(antes);
      fallar(err, 'No se pudo guardar el cambio.');
    }
  }

  return (
    <View style={{ gap: espacio.sm }}>
      {estado && estado.estado !== 'activos' && <Mensaje texto={POR_QUE_NO[estado.estado]} tono="aviso" />}
      {error && <Mensaje texto={error} />}
      {lista === null && !error && <View style={{ height: 120, borderRadius: radio.lg, backgroundColor: color.tinta100 }} />}
      {lista && (
        <Grupo titulo="Avisos en el celular">
          {lista.map((p, i) => (
            <Opcion
              key={p.tipo}
              primera={i === 0}
              titulo={p.descripcion}
              control={
                <Switch
                  value={p.activa}
                  onValueChange={(v) => void cambiar(p.tipo, v)}
                  accessibilityLabel={p.descripcion}
                  trackColor={{ false: color.tinta300, true: color.marca500 }}
                  thumbColor={color.blanco}
                />
              }
            />
          ))}
        </Grupo>
      )}
    </View>
  );
}

const c = StyleSheet.create({
  perfil: { flexDirection: 'row', alignItems: 'center', gap: espacio.lg, backgroundColor: color.blanco, borderRadius: radio.lg, borderWidth: 1, borderColor: color.tinta200, padding: espacio.lg },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: color.tinta900, alignItems: 'center', justifyContent: 'center' },
  avatarTexto: { fontWeight: '800', fontSize: 22, color: color.blanco },
});
