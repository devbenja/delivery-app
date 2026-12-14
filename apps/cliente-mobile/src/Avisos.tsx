// Fase 19: qué avisos suenan en el celular (notificaciones v0.2.0, preferencias). La bandeja los guarda igual.
import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { crearApi, SesionVencida } from './api';
import type { EstadoAvisos, PreferenciaDeAviso } from './push';
import { Grupo, Opcion, Pantalla } from './pantalla';
import { color, radio, texto } from './tema';
import { Mensaje } from './ui';

type Api = ReturnType<typeof crearApi>;

const POR_QUE_NO: Record<Exclude<EstadoAvisos['estado'], 'activos'>, string> = {
  'sin-permiso': 'Este celular no tiene permiso para mostrar avisos. Actívalo en Ajustes → Notificaciones → Antojo.',
  'no-disponible': 'Este dispositivo no puede recibir avisos (por ejemplo, en el navegador). Tus preferencias igual se guardan.',
};

export function Avisos({ api, estado, alVolver, alVencer }: { api: Api; estado: EstadoAvisos | null; alVolver: () => void; alVencer: () => void }) {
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
    // Se ve el cambio enseguida; si el gateway falla, vuelve como estaba.
    const antes = lista;
    setLista((l) => l?.map((p) => (p.tipo === tipo ? { ...p, activa } : p)) ?? l);
    try {
      setLista(await api.cambiarPreferenciasDeAvisos({ [tipo]: activa }));
    } catch (err) {
      setLista(antes);
      fallar(err, 'No se pudo guardar el cambio. Prueba de nuevo.');
    }
  }

  return (
    <Pantalla titulo="Avisos" alVolver={alVolver} etiquetaVolver="Volver a mi cuenta">
      <Text style={texto.pequeno}>Elige qué cambios de tu pedido suenan en este celular, aunque la app esté cerrada.</Text>

      {estado && estado.estado !== 'activos' && <Mensaje texto={POR_QUE_NO[estado.estado]} tono="aviso" />}
      {error && <Mensaje texto={error} />}
      {lista === null && !error && <View style={{ height: 240, borderRadius: radio.lg, backgroundColor: color.tinta100 }} />}

      {lista && (
        <Grupo>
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
                  trackColor={{ true: color.marca500, false: color.tinta300 }}
                  thumbColor={color.blanco}
                />
              }
            />
          ))}
        </Grupo>
      )}
    </Pantalla>
  );
}
