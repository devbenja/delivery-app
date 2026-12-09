// Formas de los datos según contracts/api/pagos.openapi.yaml (v0.1.0).

export interface PagarDto {
  pedido_id: string;
  token_tarjeta: string;
}

/** (v0.3.0) La propina: el monto lo elige el cliente. */
export interface PropinaDto {
  pedido_id: string;
  monto_centavos: number;
  token_tarjeta: string;
}

export interface PropinasRecibidasDto {
  moneda: string;
  total_centavos: number;
  cantidad: number;
  propinas: { pago_id: string; pedido_id: string; monto_centavos: number; recibida_en: string }[];
}

export interface PagoDto {
  id: string;
  pedido_id: string;
  cliente_id: string;
  concepto: 'PEDIDO' | 'PROPINA';
  repartidor_id: string | null;
  estado: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO' | 'REEMBOLSADO';
  monto_centavos: number;
  moneda: string;
  tarjeta: { marca: 'VISA' | 'MASTERCARD'; ultimos4: string } | null;
  autorizacion: string | null;
  motivo_rechazo: 'FONDOS_INSUFICIENTES' | 'TARJETA_VENCIDA' | 'TARJETA_RECHAZADA' | null;
  creado_en: string;
  actualizado_en: string;
}
