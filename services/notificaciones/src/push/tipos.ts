// Los tipos de aviso de cada rol (contracts/api/notificaciones.openapi.yaml v0.2.0, TipoAviso), en el orden en que
// los muestra la app, con la frase de su preferencia.
import type { TipoDestinatario, TipoNotificacion } from '../generated/prisma/client';

/** Los roles que tienen celular (las apps móviles). */
export type RolConCelular = Extract<TipoDestinatario, 'CLIENTE' | 'REPARTIDOR'>;
export const ROLES_CON_CELULAR: readonly string[] = ['CLIENTE', 'REPARTIDOR'];

export const AVISOS_DEL_ROL: Record<RolConCelular, { tipo: TipoNotificacion; descripcion: string }[]> = {
  CLIENTE: [
    { tipo: 'PEDIDO_RECIBIDO', descripcion: 'Cuando el comercio recibe tu pedido pagado' },
    { tipo: 'PEDIDO_LISTO', descripcion: 'Cuando tu pedido está listo en el comercio' },
    { tipo: 'PEDIDO_EN_CAMINO', descripcion: 'Cuando tu pedido sale del comercio' },
    { tipo: 'PEDIDO_ENTREGADO', descripcion: 'Cuando tu pedido llega' },
    { tipo: 'PEDIDO_CANCELADO', descripcion: 'Si tu pedido se cancela' },
  ],
  REPARTIDOR: [
    { tipo: 'PEDIDO_ASIGNADO', descripcion: 'Cuando te toca un pedido para llevar' },
    { tipo: 'PEDIDO_PARA_RETIRAR', descripcion: 'Cuando el comercio termina el pedido que llevas' },
    { tipo: 'PEDIDO_CANCELADO', descripcion: 'Si se cancela el pedido que ibas a retirar' },
  ],
};
