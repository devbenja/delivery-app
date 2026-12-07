import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { contratoApi, ValidacionFallida } from '@delivery/shared';
import { UsuarioDto } from '../usuarios/usuario.mapper';
import { AuthService, LoginDto, LoginResultado, RefreshDto, RegistroDto } from './auth.service';

@Controller('auth')
export class AuthController {
  private readonly contrato = contratoApi('usuarios.openapi.yaml');

  constructor(private readonly auth: AuthService) {}

  @Post('registro')
  @HttpCode(201)
  registrar(@Body() body: unknown): Promise<UsuarioDto> {
    this.validar('RegistroRequest', body);
    return this.auth.registrar(body as RegistroDto);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown): Promise<LoginResultado> {
    this.validar('LoginRequest', body);
    return this.auth.login(body as LoginDto);
  }

  @Post('refresh')
  @HttpCode(200)
  renovar(@Body() body: unknown): Promise<LoginResultado> {
    this.validar('RefreshRequest', body);
    return this.auth.renovar(body as RefreshDto);
  }

  @Post('logout')
  @HttpCode(204)
  async cerrar(@Body() body: unknown): Promise<void> {
    this.validar('RefreshRequest', body);
    await this.auth.cerrarSesion(body as RefreshDto);
  }

  private validar(esquema: string, body: unknown) {
    const resultado = this.contrato.validar(esquema, body);
    if (!resultado.ok) throw new ValidacionFallida(resultado.errores);
  }
}
