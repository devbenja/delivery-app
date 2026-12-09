// Fase 19 (app del repartidor): la parte de los avisos que habla con Expo (expo-notifications). La lógica está en src/push.ts.
// En la web se usa src/push-expo.web.ts (sin avisos): Metro elige ese archivo solo.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { activarAvisos, pedidoDelAviso, type ApiDeAvisos, type EstadoAvisos, type Notificador } from './push';

// Con la app abierta, el aviso también se muestra arriba y suena (si no, solo llegaría en segundo plano).
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** El projectId de EAS: Expo lo necesita para dar un token (app.json → extra.eas.projectId). */
function projectId(): string | undefined {
  return (Constants.expoConfig?.extra?.eas?.projectId as string | undefined) ?? Constants.easConfig?.projectId;
}

export const notificadorExpo: Notificador = {
  plataforma: Platform.OS,
  esCelular: Device.isDevice,
  async prepararCanal() {
    if (Platform.OS !== 'android') return;
    // El mismo id que manda notificaciones (channelId: 'pedidos').
    await Notifications.setNotificationChannelAsync('pedidos', { name: 'Pedidos', importance: Notifications.AndroidImportance.HIGH, sound: 'default' });
  },
  async pedirPermiso() {
    const actual = await Notifications.getPermissionsAsync();
    if (actual.granted) return true;
    return (await Notifications.requestPermissionsAsync()).granted;
  },
  async obtenerToken() {
    const id = projectId();
    if (!id) return null;
    return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
  },
};

/**
 * Con la sesión abierta, activa los avisos de este celular y, al tocar uno, llama a `alTocar` con su pedido
 * (también si la app estaba cerrada y se abrió por el aviso).
 */
export function useAvisos(api: ApiDeAvisos, alTocar: (pedidoId: string) => void): EstadoAvisos | null {
  const [estado, setEstado] = useState<EstadoAvisos | null>(null);
  const tocar = useRef(alTocar);
  tocar.current = alTocar;

  useEffect(() => {
    let vivo = true;
    void activarAvisos(api, notificadorExpo).then((e) => vivo && setEstado(e));
    const abrir = (r: Notifications.NotificationResponse | null) => {
      const id = pedidoDelAviso(r?.notification.request.content.data as Record<string, unknown> | undefined);
      if (id) tocar.current(id);
    };
    void Notifications.getLastNotificationResponseAsync().then((r) => vivo && abrir(r));
    const sub = Notifications.addNotificationResponseReceivedListener(abrir);
    return () => {
      vivo = false;
      sub.remove();
    };
  }, [api]);

  return estado;
}
