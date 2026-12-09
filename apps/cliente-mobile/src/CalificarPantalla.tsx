// Fase 20: la tarjeta "¿Cómo te fue?" que aparece al entregarse el pedido. Califica al comercio y al repartidor
// (una sola vez) y, si el cliente quiere, deja una propina: un cobro aparte, con su propia Idempotency-Key.
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ErrorApi, SesionVencida, type crearApi } from './api';
import { cuerpoCalificacion, IntentoDePropina, PROPINAS_SUGERIDAS } from './calificar';
import { formatearPrecio, textoRechazo, TARJETAS_DE_PRUEBA } from './pedido-flujo';
import { color, espacio, radio, texto } from './tema';
import { Boton, Campo, Mensaje } from './ui';

type Api = ReturnType<typeof crearApi>;

function Estrellas({ valor, alCambiar, quien }: { valor: number; alCambiar: (n: number) => void; quien: string }) {
  return (
    <View style={c.estrellas} accessibilityRole="radiogroup" aria-label={`Estrellas para ${quien}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} onPress={() => alCambiar(n)} accessibilityRole="radio" accessibilityState={{ checked: valor === n }} aria-label={`${n} estrella${n > 1 ? 's' : ''}`}>
          <Text style={[c.estrella, { color: n <= valor ? color.aviso500 : color.tinta300 }]}>★</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Calificar: estrellas y comentario opcional para el comercio y el repartidor. */
export function CalificarPedido({ api, pedidoId, alCalificar, alVencer }: { api: Api; pedidoId: string; alCalificar: (e: { comercio: number; repartidor: number }) => void; alVencer: () => void }) {
  const [comercio, setComercio] = useState(0);
  const [repartidor, setRepartidor] = useState(0);
  const [comentarioComercio, setComentarioComercio] = useState('');
  const [comentarioRepartidor, setComentarioRepartidor] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async () => {
    setEnviando(true);
    setError(null);
    try {
      await api.calificarPedido(pedidoId, cuerpoCalificacion({ comercio, repartidor, comentarioComercio, comentarioRepartidor }));
      alCalificar({ comercio, repartidor });
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      // 409: ya estaba calificado (por ejemplo, desde otro dispositivo); se da por hecho.
      if (err instanceof ErrorApi && err.status === 409 && /calificad/i.test(err.message)) return alCalificar({ comercio, repartidor });
      setError(err instanceof Error ? err.message : 'No pudimos guardar tu calificación.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <View style={c.caja}>
      <Text style={texto.tituloMd}>¿Cómo te fue?</Text>
      <Text style={texto.micro}>El comercio</Text>
      <Estrellas valor={comercio} alCambiar={setComercio} quien="el comercio" />
      <Campo placeholder="Un comentario para el comercio (opcional)" value={comentarioComercio} onChangeText={setComentarioComercio} maxLength={500} />
      <Text style={texto.micro}>Tu repartidor</Text>
      <Estrellas valor={repartidor} alCambiar={setRepartidor} quien="el repartidor" />
      <Campo placeholder="Un comentario para el repartidor (opcional)" value={comentarioRepartidor} onChangeText={setComentarioRepartidor} maxLength={500} />
      {error && <Mensaje texto={error} />}
      <Boton texto={enviando ? 'Enviando…' : 'Enviar calificación'} alTocar={enviar} deshabilitado={enviando || !comercio || !repartidor} />
    </View>
  );
}

/** La propina: elegir monto y tarjeta. Reintentar el mismo intento repite la clave, así nunca se cobra dos veces. */
export function DejarPropina({ api, pedidoId, alVencer }: { api: Api; pedidoId: string; alVencer: () => void }) {
  const intento = useMemo(() => new IntentoDePropina(), []);
  const [monto, setMonto] = useState<number>(PROPINAS_SUGERIDAS[1]);
  const [tarjeta, setTarjeta] = useState<string>(TARJETAS_DE_PRUEBA[0].token);
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ texto: string; tono: 'exito' | 'peligro' } | null>(null);
  const [lista, setLista] = useState(false);

  const dejar = async () => {
    setEnviando(true);
    setMensaje(null);
    try {
      const pago = await api.dejarPropina(pedidoId, monto, tarjeta, intento.clavePara(monto, tarjeta));
      intento.terminado();
      if (pago.estado === 'APROBADO') {
        setLista(true);
        setMensaje({ texto: `¡Gracias! Tu repartidor recibe ${formatearPrecio(monto)}.`, tono: 'exito' });
      } else {
        setMensaje({ texto: textoRechazo(pago.motivo_rechazo), tono: 'peligro' });
      }
    } catch (err) {
      if (err instanceof SesionVencida) return alVencer();
      // Un 4xx es definitivo (otra propina ya aprobada, plazo vencido): el próximo toque es un intento nuevo.
      // Un error de red no: se reintenta con la misma clave.
      if (err instanceof ErrorApi && err.status < 500) intento.terminado();
      if (err instanceof ErrorApi && err.status === 409 && /propina/i.test(err.message)) setLista(true);
      setMensaje({ texto: err instanceof Error ? err.message : 'No pudimos cobrar la propina.', tono: 'peligro' });
    } finally {
      setEnviando(false);
    }
  };

  if (lista) return mensaje ? <Mensaje texto={mensaje.texto} tono={mensaje.tono === 'exito' ? 'exito' : 'info'} /> : null;

  return (
    <View style={c.caja}>
      <Text style={texto.tituloMd}>¿Una propina para tu repartidor?</Text>
      <Text style={texto.pequeno}>Es opcional y va completa para quien te trajo el pedido.</Text>
      <View style={c.fila}>
        {PROPINAS_SUGERIDAS.map((m) => (
          <Pressable key={m} onPress={() => setMonto(m)} style={[c.chip, monto === m && c.chipActivo]} accessibilityRole="radio" accessibilityState={{ checked: monto === m }}>
            <Text style={[texto.cuerpo, { fontWeight: '700', color: monto === m ? color.marca700 : color.tinta700 }]}>{formatearPrecio(m)}</Text>
          </Pressable>
        ))}
      </View>
      <View style={c.fila}>
        {TARJETAS_DE_PRUEBA.map((t) => (
          <Pressable key={t.token} onPress={() => setTarjeta(t.token)} style={[c.chip, tarjeta === t.token && c.chipActivo]} accessibilityRole="radio" accessibilityState={{ checked: tarjeta === t.token }} aria-label={t.etiqueta}>
            <Text style={[texto.pequeno, tarjeta === t.token && { color: color.marca700 }]}>
              {t.marca} ••{t.ultimos4}
            </Text>
          </Pressable>
        ))}
      </View>
      {mensaje && <Mensaje texto={mensaje.texto} tono={mensaje.tono} />}
      <Boton texto={enviando ? 'Cobrando…' : `Dejar ${formatearPrecio(monto)}`} alTocar={dejar} deshabilitado={enviando} variante="secundario" />
    </View>
  );
}

const c = StyleSheet.create({
  caja: { gap: espacio.sm, paddingTop: espacio.md, borderTopWidth: 1, borderTopColor: color.tinta200 },
  estrellas: { flexDirection: 'row', gap: espacio.xs },
  estrella: { fontSize: 32, lineHeight: 36 },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.sm },
  chip: { paddingHorizontal: espacio.md, paddingVertical: espacio.sm, borderRadius: radio.full, borderWidth: 1, borderColor: color.tinta200, backgroundColor: color.blanco },
  chipActivo: { borderColor: color.marca500, backgroundColor: color.marca50 },
});
