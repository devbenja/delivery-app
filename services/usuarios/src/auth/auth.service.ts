import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { NoAutenticado } from '@delivery/shared';
import type { Rol } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { aUsuarioDto, UsuarioDto } from '../usuarios/usuario.mapper';
import { PasswordHasher } from './password-hasher';
import { TokenService } from './token.service';

export type RegistroDto = { email: string; password: string; nombre: string; rol: Exclude<Rol, 'ADMIN'> };
export type LoginDto = { email: string; password: string };
export type LoginResultado = { access_token: string; token_type: 'Bearer'; expires_in: number; usuario: UsuarioDto };

const CREDENCIALES_INVALIDAS = 'Email o contraseña incorrectos';

const normalizarEmail = (email: string) => email.toLowerCase();

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async registrar(dto: RegistroDto): Promise<UsuarioDto> {
    const passwordHash = await this.hasher.hashear(dto.password);
    try {
      const usuario = await this.prisma.usuario.create({
        data: { id: randomUUID(), email: normalizarEmail(dto.email), passwordHash, nombre: dto.nombre, rol: dto.rol },
      });
      return aUsuarioDto(usuario);
    } catch (err) {
      // P2002 = violación de unicidad: el índice único de email es la fuente de verdad (también ante dos registros simultáneos).
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException('Ya existe una cuenta con ese email');
      }
      throw err;
    }
  }

  async login(dto: LoginDto): Promise<LoginResultado> {
    const usuario = await this.prisma.usuario.findUnique({ where: { email: normalizarEmail(dto.email) } });

    // Se verifica SIEMPRE (con un hash ficticio si el email no existe) y se responde el mismo error:
    // así no se revela qué emails tienen cuenta, ni por el mensaje ni por el tiempo de respuesta.
    const valida = await this.hasher.verificar(usuario?.passwordHash, dto.password);
    if (!usuario || !valida) throw new NoAutenticado(CREDENCIALES_INVALIDAS);

    return {
      access_token: await this.tokens.emitir({ sub: usuario.id, rol: usuario.rol }),
      token_type: 'Bearer',
      expires_in: this.tokens.validezSegundos,
      usuario: aUsuarioDto(usuario),
    };
  }
}
