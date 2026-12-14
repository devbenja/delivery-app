// La pestaña "Ganancias" (Fases 20 y 21): cuánto ganaste, según el libro contable, y cómo te califican.
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SesionVencida, type crearApi } from './api';
import { anchosDeBarras, cordobas, nombreDelDia, textoCalificacion, textoMovimiento, type MiCalificacion, type MisGanancias } from './ganancias';
import { Grupo, Icono, IconoEnCirculo, Pantalla } from './pantalla';
import { color, espacio, numeros, radio, sombra, texto } from './tema';
import { Mensaje, Tarjeta } from './ui';

/** Cada cuánto se refrescan la calificación y las ganancias (las propinas llegan cuando el cliente quiere). */
const INTERVALO_GANANCIAS_MS = 60_000;

/** (Fase 20 y 21) Cómo te califican y cuánto ganaste, según el libro contable: hoy, cada día y cada movimiento. */
export function Ganancias({ api, alVencer }: { api: ReturnType<typeof crearApi>; alVencer: () => void }) {
  const [calificacion, setCalificacion] = useState<MiCalificacion | null>(null);
  const [ganancias, setGanancias] = useState<MisGanancias | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let vivo = true;
    const leer = () =>
      Promise.all([api.miCalificacion(), api.misGanancias(7)])
        .then(([c, g]) => {
          if (!vivo) return;
          setCalificacion(c);
          setGanancias(g);
          setError(false);
        })
        .catch((err) => (err instanceof SesionVencida ? alVencer() : vivo && setError(true)));
    void leer();
    const timer = setInterval(leer, INTERVALO_GANANCIAS_MS);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  const hoy = ganancias?.por_dia[0]?.dia ?? '';
  const anchos = ganancias ? anchosDeBarras(ganancias.por_dia) : [];
  const entregas = ganancias?.por_dia[0]?.entregas ?? 0;

  return (
    <Pantalla titulo="Ganancias" conPestanas>
      {error && <Mensaje texto="No se pudieron leer tus ganancias. Reintentamos en un minuto." />}
      {!ganancias && !error && [132, 220].map((alto) => <View key={alto} style={{ height: alto, borderRadius: radio.lg, backgroundColor: color.tinta100 }} />)}
      {ganancias && (
        <>
          <View style={g.hoy}>
            <Text style={g.sobre}>Hoy</Text>
            <Text style={[g.monto, numeros]} numberOfLines={1} adjustsFontSizeToFit>
              {cordobas(ganancias.hoy_centavos)}
            </Text>
            <View style={g.pieHoy}>
              <View style={{ flex: 1 }}>
                <Text style={g.sobre}>Entregas hoy</Text>
                <Text style={[g.dato, numeros]}>{entregas}</Text>
              </View>
              <View style={{ flex: 2 }}>
                <Text style={g.sobre}>En total</Text>
                <Text style={[g.dato, numeros]} numberOfLines={1}>
                  {cordobas(ganancias.saldo_centavos)}
                </Text>
              </View>
            </View>
          </View>

          {calificacion && (
            <Tarjeta estilo={{ flexDirection: 'row', alignItems: 'center' }}>
              <IconoEnCirculo nombre="star" fondo={color.aviso50} tinta={color.aviso500} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={texto.tituloMd}>Tu calificación</Text>
                <Text style={[texto.pequeno, numeros]}>{textoCalificacion(calificacion)}</Text>
              </View>
            </Tarjeta>
          )}

          <Tarjeta>
            <Text style={texto.tituloMd}>Últimos 7 días</Text>
            <View style={{ gap: espacio.md }} accessibilityLabel="Ganancias de los últimos 7 días">
              {ganancias.por_dia.map((d, i) => (
                <View key={d.dia} style={g.dia}>
                  <Text style={[texto.pequeno, { width: 80 }]} numberOfLines={1}>
                    {nombreDelDia(d.dia, hoy)}
                  </Text>
                  <View style={g.riel}>
                    <View style={{ width: `${Math.round(anchos[i] * 100)}%`, height: '100%', borderRadius: radio.full, backgroundColor: color.exito500 }} />
                  </View>
                  <Text style={[texto.pequeno, numeros, { width: 88, textAlign: 'right', color: d.total_centavos ? color.tinta900 : color.tinta500, fontWeight: d.total_centavos ? '700' : '500' }]}>{cordobas(d.total_centavos)}</Text>
                </View>
              ))}
            </View>
          </Tarjeta>

          {ganancias.movimientos.length === 0 ? (
            <Text style={[texto.pequeno, { textAlign: 'center' }]}>Todavía no hay movimientos: tu primera entrega aparece aquí.</Text>
          ) : (
            <Grupo titulo="Últimos movimientos">
              {ganancias.movimientos.slice(0, 10).map((m, i) => (
                <View key={m.asiento_id} style={[g.movimiento, i > 0 && { borderTopWidth: 1, borderTopColor: color.tinta200 }]}>
                  <Icono nombre={m.revierte_a ? 'return-up-back' : m.tipo === 'ENTREGA' ? 'bicycle' : 'heart'} tinta={color.tinta500} />
                  <Text style={[texto.cuerpo, { flex: 1 }]}>{textoMovimiento(m)}</Text>
                  <Text style={[texto.cuerpo, numeros, { color: m.monto_centavos < 0 ? color.peligro500 : color.exito500, fontWeight: '700' }]}>
                    {m.monto_centavos > 0 ? '+' : ''}
                    {cordobas(m.monto_centavos)}
                  </Text>
                </View>
              ))}
            </Grupo>
          )}
        </>
      )}
    </Pantalla>
  );
}

const g = StyleSheet.create({
  hoy: { backgroundColor: color.tinta900, borderRadius: radio.xl, padding: espacio.xl, gap: espacio.xs, ...sombra.md },
  sobre: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: '600' },
  monto: { color: color.blanco, fontSize: 38, fontWeight: '800', letterSpacing: -1 },
  pieHoy: { flexDirection: 'row', gap: espacio.lg, marginTop: espacio.md, paddingTop: espacio.lg, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.15)' },
  dato: { color: color.blanco, fontSize: 17, fontWeight: '700' },
  dia: { flexDirection: 'row', alignItems: 'center', gap: espacio.sm },
  riel: { flex: 1, height: 10, borderRadius: radio.full, backgroundColor: color.tinta100, overflow: 'hidden' },
  movimiento: { flexDirection: 'row', alignItems: 'center', gap: espacio.md, paddingHorizontal: espacio.lg, paddingVertical: 14 },
});
