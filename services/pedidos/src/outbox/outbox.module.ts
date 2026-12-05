import { Module } from '@nestjs/common';
import { OutboxWorker } from './outbox.worker';
import { RabbitPublisher } from './rabbitmq.publisher';

@Module({
  providers: [OutboxWorker, RabbitPublisher],
})
export class OutboxModule {}
