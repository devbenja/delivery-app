// Entrar o crear una cuenta (Fase 25). Las reglas del formulario están en registro.ts.
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ErrorApi, login, registrar, type Sesion } from './api';
import { Icono, useAtras, useMargenes } from './pantalla';
import { errorDelFormulario, textoErrorRegistro } from './registro';
import { color, espacio, radio, texto } from './tema';
import { Boton, Campo, Mensaje } from './ui';

export function Acceso({ aviso, alEntrar }: { aviso: string | null; alEntrar: (s: Sesion) => void }) {
  const [modo, setModo] = useState<'entrar' | 'crear'>('entrar');
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mensaje, setMensaje] = useState<{ texto: string; tono: 'peligro' | 'exito' } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const margen = useMargenes();
  const creando = modo === 'crear';

  function cambiarA(nuevo: typeof modo) {
    setModo(nuevo);
    setMensaje(null);
  }
  useAtras(creando ? () => cambiarA('entrar') : null);

  const fallo = (contenido: string) => setMensaje({ texto: contenido, tono: 'peligro' });

  async function entrar() {
    try {
      const s = await login(email.trim(), password);
      if (s.usuario.rol !== 'CLIENTE') fallo('Esta app es para clientes.');
      else alEntrar(s);
    } catch (err) {
      if (err instanceof ErrorApi && err.status === 401) fallo('Email o contraseña incorrectos.');
      else if (err instanceof ErrorApi && err.status === 429) fallo('Demasiados intentos. Espera un minuto.');
      else fallo('No se pudo conectar con el servidor.');
    }
  }

  async function crear() {
    const datos = { nombre, email, password };
    const falta = errorDelFormulario(datos);
    if (falta) return fallo(falta);
    try {
      await registrar(datos);
    } catch (err) {
      return fallo(textoErrorRegistro(err));
    }
    // La cuenta ya existe: si el primer ingreso falla (sin red), no hay que registrarse de nuevo.
    try {
      alEntrar(await login(email.trim(), password));
    } catch {
      setModo('entrar');
      setMensaje({ texto: 'Tu cuenta está creada. Entra con tu contraseña.', tono: 'exito' });
    }
  }

  async function enviar() {
    if (enviando) return;
    setEnviando(true);
    setMensaje(null);
    await (creando ? crear() : entrar());
    setEnviando(false);
  }

  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" bounces={false}>
      <View style={[l.hero, { paddingTop: margen.top + espacio.xl }]}>
        {!creando && (
          <Text style={l.emojis} aria-hidden>
            🍕 🫔 🥤 🍔
          </Text>
        )}
        <Text style={l.logo}>antojo</Text>
        {!creando && <Text style={l.lema}>Lo que se te antoja, en la puerta de tu casa.</Text>}
      </View>
      <View style={l.hoja}>
        <View style={[l.formulario, { paddingBottom: margen.bottom + espacio.xxl }]}>
          <View style={{ gap: 4 }}>
            <Text style={texto.tituloLg}>{creando ? 'Crea tu cuenta' : 'Bienvenido 👋'}</Text>
            <Text style={texto.cuerpo}>{creando ? 'Es gratis y toma un minuto.' : 'Entra para pedir en Managua.'}</Text>
          </View>
          {creando && (
            <Campo etiqueta="Nombre" value={nombre} onChangeText={setNombre} autoCapitalize="words" autoComplete="name" maxLength={100} placeholder="Cómo te llamas" accessibilityLabel="Nombre" />
          )}
          <Campo
            etiqueta="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            maxLength={254}
            placeholder="tu@correo.com"
            accessibilityLabel="Email"
          />
          <CampoClave valor={password} alCambiar={setPassword} nueva={creando} alEnviar={() => void enviar()} />
          {mensaje ? <Mensaje texto={mensaje.texto} tono={mensaje.tono} /> : aviso && <Mensaje texto={aviso} tono="aviso" />}
          <Boton texto={creando ? (enviando ? 'Creando…' : 'Crear cuenta') : enviando ? 'Entrando…' : 'Entrar'} alTocar={() => void enviar()} deshabilitado={enviando} />
          <Pressable onPress={() => cambiarA(creando ? 'entrar' : 'crear')} disabled={enviando} accessibilityRole="button" style={({ pressed }) => [l.cambiar, pressed && { opacity: 0.6 }]}>
            <Text style={texto.cuerpo}>
              {creando ? '¿Ya tienes cuenta? ' : '¿Eres nuevo? '}
              <Text style={{ color: color.marca700, fontWeight: '700' }}>{creando ? 'Entra' : 'Crea tu cuenta'}</Text>
            </Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

/** La contraseña, con un ojo para verla: en el teléfono es fácil equivocarse. */
function CampoClave({ valor, alCambiar, nueva, alEnviar }: { valor: string; alCambiar: (t: string) => void; nueva: boolean; alEnviar: () => void }) {
  const [visible, setVisible] = useState(false);
  return (
    <View>
      <Campo
        etiqueta="Contraseña"
        value={valor}
        onChangeText={alCambiar}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={nueva ? 'new-password' : 'current-password'}
        maxLength={128}
        placeholder={nueva ? 'Mínimo 8 caracteres' : undefined}
        accessibilityLabel="Contraseña"
        onSubmitEditing={alEnviar}
        style={{ paddingRight: 52 }}
      />
      <Pressable onPress={() => setVisible(!visible)} accessibilityRole="button" aria-label={visible ? 'Ocultar la contraseña' : 'Ver la contraseña'} style={l.ojo}>
        <Icono nombre={visible ? 'eye-off-outline' : 'eye-outline'} tamano={22} tinta={color.tinta500} />
      </Pressable>
    </View>
  );
}

const l = StyleSheet.create({
  hero: { backgroundColor: color.marca500, paddingBottom: 52, paddingHorizontal: espacio.xxl, alignItems: 'center', gap: espacio.sm },
  emojis: { fontSize: 34, letterSpacing: 6, marginBottom: espacio.sm },
  logo: { color: color.blanco, fontSize: 52, fontWeight: '900', letterSpacing: -2 },
  lema: { color: 'rgba(255,255,255,0.9)', fontSize: 16, fontWeight: '500', textAlign: 'center' },
  hoja: { flex: 1, backgroundColor: color.fondo, borderTopLeftRadius: radio.xl + 8, borderTopRightRadius: radio.xl + 8, marginTop: -28, paddingTop: espacio.xxl },
  formulario: { gap: espacio.lg, paddingHorizontal: espacio.xxl, maxWidth: 440, width: '100%', alignSelf: 'center' },
  ojo: { position: 'absolute', right: 2, bottom: 2, width: 46, height: 44, alignItems: 'center', justifyContent: 'center' },
  cambiar: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
