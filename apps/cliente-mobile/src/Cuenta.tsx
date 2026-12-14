// La pestaña "Cuenta": quién eres, los avisos y cerrar la sesión (lejos de los botones de comprar).
import { StyleSheet, Text, View } from 'react-native';
import type { Usuario } from './api';
import { Grupo, Opcion, Pantalla } from './pantalla';
import { color, espacio, radio, texto } from './tema';
import { iniciales, tonoDe } from './visual';

export function Cuenta({ usuario, alDirecciones, alAvisos, alSalir, alCerrarTodas }: { usuario: Usuario; alDirecciones: () => void; alAvisos: () => void; alSalir: () => void; alCerrarTodas: () => void }) {
  return (
    <Pantalla titulo="Mi cuenta" conPestanas>
      <View style={c.perfil}>
        <View style={[c.avatar, { backgroundColor: tonoDe(usuario.nombre) }]} aria-hidden>
          <Text style={c.avatarTexto}>{iniciales(usuario.nombre)}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={texto.tituloLg} numberOfLines={2}>
            {usuario.nombre}
          </Text>
          <Text style={texto.pequeno}>Cliente · Managua, Nicaragua</Text>
        </View>
      </View>

      <Grupo titulo="Preferencias">
        <Opcion primera icono="location-outline" titulo="Mis direcciones" detalle="Casa, trabajo y cómo llegar" alTocar={alDirecciones} />
        <Opcion icono="notifications-outline" titulo="Avisos" detalle="Qué cambios de tu pedido suenan en el celular" alTocar={alAvisos} />
      </Grupo>

      <Grupo titulo="Sesión">
        <Opcion primera icono="log-out-outline" titulo="Salir" detalle="Cierra la sesión en este celular" alTocar={alSalir} />
        <Opcion icono="shield-outline" titulo="Cerrar sesión en todos los dispositivos" detalle="Si perdiste el teléfono o entraste en uno ajeno" alTocar={alCerrarTodas} peligro />
      </Grupo>
    </Pantalla>
  );
}

const c = StyleSheet.create({
  perfil: { flexDirection: 'row', alignItems: 'center', gap: espacio.lg, backgroundColor: color.blanco, borderRadius: radio.lg, borderWidth: 1, borderColor: color.tinta200, padding: espacio.lg },
  avatar: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  avatarTexto: { fontWeight: '800', fontSize: 22, color: color.tinta900 },
});
