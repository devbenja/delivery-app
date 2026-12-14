import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DireccionesController } from '../direcciones/direcciones.controller';
import { DireccionesService } from '../direcciones/direcciones.service';
import { ComerciosController } from './comercios.controller';
import { UsuariosController } from './usuarios.controller';

@Module({
  imports: [AuthModule],
  controllers: [UsuariosController, DireccionesController, ComerciosController],
  providers: [DireccionesService],
})
export class UsuariosModule {}
