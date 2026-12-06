import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComerciosController } from './comercios.controller';
import { UsuariosController } from './usuarios.controller';

@Module({
  imports: [AuthModule],
  controllers: [UsuariosController, ComerciosController],
})
export class UsuariosModule {}
