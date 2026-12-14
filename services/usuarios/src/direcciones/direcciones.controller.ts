import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { contratoApi, JwtAuthGuard, RequestAutenticado, ValidacionFallida } from '@delivery/shared';
import { DireccionDto, DireccionesService, DireccionRequest } from './direcciones.service';

/** `/usuarios/me/direcciones`: siempre las del dueño del token (contracts/api/usuarios.openapi.yaml v0.5.0). */
@Controller('usuarios/me/direcciones')
@UseGuards(JwtAuthGuard)
export class DireccionesController {
  private readonly contrato = contratoApi('usuarios.openapi.yaml');

  constructor(private readonly direcciones: DireccionesService) {}

  @Get()
  async listar(@Req() req: RequestAutenticado): Promise<{ direcciones: DireccionDto[] }> {
    return { direcciones: await this.direcciones.listar(this.cliente(req)) };
  }

  @Post()
  guardar(@Req() req: RequestAutenticado, @Body() body: unknown): Promise<DireccionDto> {
    return this.direcciones.guardar(this.cliente(req), this.validar(body));
  }

  @Put(':id')
  cambiar(@Req() req: RequestAutenticado, @Param('id') id: string, @Body() body: unknown): Promise<DireccionDto> {
    return this.direcciones.cambiar(this.cliente(req), id, this.validar(body));
  }

  @Delete(':id')
  @HttpCode(204)
  borrar(@Req() req: RequestAutenticado, @Param('id') id: string): Promise<void> {
    return this.direcciones.borrar(this.cliente(req), id);
  }

  @Put(':id/predeterminada')
  @HttpCode(204)
  elegir(@Req() req: RequestAutenticado, @Param('id') id: string): Promise<void> {
    return this.direcciones.elegir(this.cliente(req), id);
  }

  private cliente(req: RequestAutenticado): string {
    if (req.usuario.rol !== 'CLIENTE') throw new ForbiddenException('Solo los clientes tienen direcciones de entrega');
    return req.usuario.sub;
  }

  private validar(body: unknown): DireccionRequest {
    const resultado = this.contrato.validar('DireccionRequest', body);
    if (!resultado.ok) throw new ValidacionFallida(resultado.errores);
    return body as DireccionRequest;
  }
}
