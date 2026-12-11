import { All, Controller, ForbiddenException, Inject, NotFoundException, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { buscarRuta } from './rutas';
import { ProxyService } from './proxy.service';
import { DemasiadosIntentos, VERIFICADOR_JWT, VerificadorJwt } from '@delivery/shared';
import { LimitadorIntentos } from './limitador-intentos';

/**
 * La recepción: toda solicitud entra por aquí y pasa por estos controles, en orden:
 *   1. ¿Existe la ruta?                 no → 404
 *   2. ¿Le quedan intentos a esta IP?   no → 429  (solo login y registro)
 *   3. ¿Trae una pulsera válida?        no → 401  (solo rutas protegidas)
 *   4. ¿Su rol puede pasar?             no → 403
 *   5. ¿Actúa a su propio nombre?       no → 403
 * Solo entonces se reenvía al servicio: lo rechazado aquí no llega a los servicios.
 * Los servicios igual vuelven a verificar el token: el gateway es la primera barrera, no la única.
 */
@Controller()
export class GatewayController {
  constructor(
    @Inject(VERIFICADOR_JWT) private readonly jwt: VerificadorJwt,
    private readonly proxy: ProxyService,
    private readonly limitador: LimitadorIntentos,
  ) {}

  @All('*ruta')
  async atender(@Req() req: Request, @Res() res: Response): Promise<void> {
    const encontrada = buscarRuta(req.method, req.path);
    if (!encontrada) throw new NotFoundException(`No existe la ruta ${req.method} ${req.path}`);
    const { ruta, captura } = encontrada;

    if (ruta.limitada) {
      // req.ip es la IP de la conexión. X-Forwarded-For solo cuenta si lo manda un proxy de confianza (TRUST_PROXY).
      const espera = this.limitador.intentar(req.ip ?? 'desconocida');
      if (espera !== undefined) throw new DemasiadosIntentos(espera);
    }

    if (ruta.acceso !== 'publica') {
      const identidad = await this.jwt.verificarAuthorization(req.headers.authorization);

      if (!ruta.acceso.includes(identidad.rol)) {
        throw new ForbiddenException(`El rol ${identidad.rol} no puede usar ${req.method} ${req.path}`);
      }

      const clienteId = (req.body as { cliente_id?: unknown } | undefined)?.cliente_id;
      if (ruta.exigirClientePropio && clienteId !== undefined && clienteId !== identidad.sub) {
        throw new ForbiddenException('No puedes crear pedidos a nombre de otro cliente');
      }
    }

    await this.proxy.reenviar(ruta.servicio, ruta.destino(captura), req, res);
  }
}
