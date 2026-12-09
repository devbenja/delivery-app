import { Module } from '@nestjs/common';
import { CuponesController } from '../cupones/cupones.controller';
import { CuponesService } from '../cupones/cupones.service';
import { PedidosController } from './pedidos.controller';
import { PedidosService } from './pedidos.service';
import { BarridoVencimientos, consumidorSaga } from './saga';

@Module({
  controllers: [PedidosController, CuponesController],
  providers: [PedidosService, CuponesService, consumidorSaga, BarridoVencimientos],
})
export class PedidosModule {}
