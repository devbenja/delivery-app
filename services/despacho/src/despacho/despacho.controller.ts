import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { contratoApi, ErrorDeCampo, JwtAuthGuard, RequestAutenticado, ValidacionFallida, type Rol } from '@delivery/shared';
import { CotizacionEnvioDto, CotizacionService } from './cotizacion';
import { DespachoService, ResultadoPaso } from './despacho.service';
import type { Punto } from './ruteo.service';

const UUID = { type: 'string', format: 'uuid' } as const;
const LATITUD = { type: 'number', minimum: -90, maximum: 90 } as const;
const LONGITUD = { type: 'number', minimum: -180, maximum: 180 } as const;
const RADIO = { type: 'integer', minimum: 100, maximum: 50_000 } as const;
const LIMITE = { type: 'integer', minimum: 1, maximum: 50 } as const;

/** Los query params llegan como texto: se convierten solo si parecen números (si no, el contrato los rechaza). */
const comoNumero = (texto: string | undefined) => (texto !== undefined && /^-?\d+(\.\d+)?$/.test(texto) ? Number(texto) : texto);

/** Contrato: contracts/api/despacho.openapi.yaml */
@Controller()
@UseGuards(JwtAuthGuard)
export class DespachoController {
  private readonly contrato = contratoApi('despacho.openapi.yaml');

  constructor(
    private readonly despacho: DespachoService,
    private readonly cotizaciones: CotizacionService,
  ) {}

  @Put('repartidores/me/ubicacion')
  @HttpCode(204)
  async ubicacionRepartidor(@Req() req: RequestAutenticado, @Body() cuerpo: unknown): Promise<void> {
    this.exigirRol(req, 'REPARTIDOR');
    await this.despacho.actualizarUbicacionRepartidor(req.usuario.sub, this.coordenadas(cuerpo));
  }

  @Get('repartidores/me/asignacion')
  asignacion(@Req() req: RequestAutenticado) {
    this.exigirRol(req, 'REPARTIDOR');
    return this.despacho.asignacionDe(req.usuario.sub);
  }

  /** (v0.6.0) El promedio de estrellas del repartidor. */
  @Get('repartidores/me/calificacion')
  async miCalificacion(@Req() req: RequestAutenticado) {
    this.exigirRol(req, 'REPARTIDOR');
    return (await this.despacho.calificacionDe(req.usuario.sub)) ?? { promedio: null, cantidad: 0 };
  }

  /** Todos los conectados, para el mapa del panel de administración (v0.5.0). */
  @Get('repartidores/conectados')
  async conectados(@Req() req: RequestAutenticado) {
    this.exigirRol(req, 'ADMIN');
    return { repartidores: await this.despacho.conectados() };
  }

  @Get('repartidores/cercanos')
  async cercanos(
    @Req() req: RequestAutenticado,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('radio_m') radio?: string,
    @Query('limite') limite?: string,
  ) {
    this.exigirRol(req, 'ADMIN');
    const valores = { lat: comoNumero(lat), lng: comoNumero(lng), radio_m: comoNumero(radio) ?? 3_000, limite: comoNumero(limite) ?? 10 };
    this.validarValores([
      [LATITUD, valores.lat, 'lat'],
      [LONGITUD, valores.lng, 'lng'],
      [RADIO, valores.radio_m, 'radio_m'],
      [LIMITE, valores.limite, 'limite'],
    ]);
    const centro = { lat: valores.lat as number, lng: valores.lng as number };
    return { repartidores: await this.despacho.cercanos(centro, valores.radio_m as number, valores.limite as number) };
  }

  @Put('comercios/me/ubicacion')
  @HttpCode(204)
  async ubicacionComercio(@Req() req: RequestAutenticado, @Body() cuerpo: unknown): Promise<void> {
    this.exigirRol(req, 'COMERCIO');
    await this.despacho.actualizarUbicacionComercio(req.usuario.sub, this.coordenadas(cuerpo));
  }

  /** Cuánto cuesta el envío (v0.4.0): la cotización queda a nombre del cliente del token. */
  @Post('cotizaciones/envio')
  @HttpCode(201)
  async cotizarEnvio(@Req() req: RequestAutenticado, @Body() cuerpo: unknown): Promise<CotizacionEnvioDto> {
    this.exigirRol(req, 'CLIENTE');
    const v = this.contrato.validar('CotizarEnvioRequest', cuerpo);
    if (!v.ok) throw new ValidacionFallida(v.errores);
    const { comercio_id, destino } = cuerpo as { comercio_id: string; destino: Punto };
    return this.cotizaciones.cotizar(req.usuario.sub, comercio_id, { lat: destino.lat, lng: destino.lng });
  }

  @Get('pedidos/:pedidoId/seguimiento')
  async seguimiento(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string) {
    this.validarValores([[UUID, pedidoId, 'pedidoId']]);
    const s = await this.despacho.seguimiento(req.usuario, pedidoId);
    if (!s) throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    return s;
  }

  @Put('pedidos/:pedidoId/retirado')
  @HttpCode(204)
  async retirado(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<void> {
    this.exigirRol(req, 'REPARTIDOR');
    this.validarValores([[UUID, pedidoId, 'pedidoId']]);
    this.responder(pedidoId, await this.despacho.marcarRetirado(req.usuario.sub, pedidoId));
  }

  @Put('pedidos/:pedidoId/entregado')
  @HttpCode(204)
  async entregado(@Req() req: RequestAutenticado, @Param('pedidoId') pedidoId: string): Promise<void> {
    this.exigirRol(req, 'REPARTIDOR');
    this.validarValores([[UUID, pedidoId, 'pedidoId']]);
    this.responder(pedidoId, await this.despacho.marcarEntregado(req.usuario.sub, pedidoId));
  }

  /** 'ok' y 'repetido' → 204 (idempotente); el pedido de otro → 404; un paso fuera de orden → 409. */
  private responder(pedidoId: string, resultado: ResultadoPaso) {
    if (resultado === 'no-existe') throw new NotFoundException(`No existe el pedido ${pedidoId}`);
    if (resultado === 'sin-listo') throw new ConflictException(`El comercio todavía no marcó listo el pedido ${pedidoId}`);
    if (resultado === 'invalido') throw new ConflictException(`El pedido ${pedidoId} no está en el paso que corresponde`);
  }

  // El gateway ya filtra por rol; el servicio lo vuelve a mirar porque es la última barrera.
  private exigirRol(req: RequestAutenticado, rol: Rol) {
    if (req.usuario.rol !== rol) throw new ForbiddenException(`Solo ${rol} puede usar esta operación`);
  }

  private coordenadas(cuerpo: unknown): Punto {
    const v = this.contrato.validar('Coordenadas', cuerpo);
    if (!v.ok) throw new ValidacionFallida(v.errores);
    return cuerpo as Punto;
  }

  private validarValores(valores: [object, unknown, string][]) {
    const errores: ErrorDeCampo[] = [];
    for (const [esquema, valor, campo] of valores) {
      const v = this.contrato.validarValor(esquema, valor, campo);
      if (!v.ok) errores.push(...v.errores);
    }
    if (errores.length) throw new ValidacionFallida(errores);
  }
}
