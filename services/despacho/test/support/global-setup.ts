// Levanta un Redis y un RabbitMQ desechables (Testcontainers) para toda la suite.
// Así los tests nunca tocan el Redis ni el RabbitMQ de desarrollo de infra/docker-compose.yml.
import { RabbitMQContainer, StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    redisUrl: string;
    rabbitmqUrl: string;
  }
}

let redis: StartedRedisContainer | undefined;
let rabbit: StartedRabbitMQContainer | undefined;

export async function setup(project: TestProject) {
  [redis, rabbit] = await Promise.all([
    new RedisContainer('redis:7-alpine').start(),
    new RabbitMQContainer('rabbitmq:3.13-management-alpine').start(),
  ]);
  project.provide('redisUrl', redis.getConnectionUrl());
  project.provide('rabbitmqUrl', rabbit.getAmqpUrl());
}

export async function teardown() {
  await Promise.all([redis?.stop(), rabbit?.stop()]);
}
