import { Module } from '@nestjs/common';
import { PedidosController } from './pedidos.controller';
import { PedidosService } from './pedidos.service';
import { BarridoVencimientos, consumidorSaga } from './saga';

@Module({
  controllers: [PedidosController],
  providers: [PedidosService, consumidorSaga, BarridoVencimientos],
})
export class PedidosModule {}
