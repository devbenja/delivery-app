import { randomBytes } from 'node:crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import argon2 from 'argon2';

/**
 * La "picadora de carne": convierte contraseñas en hashes Argon2id que no se pueden revertir.
 * Parámetros mínimos recomendados por OWASP para Argon2id: 19 MiB de memoria, 2 iteraciones, 1 hilo.
 * El hash resultante guarda dentro el algoritmo, los parámetros y una sal aleatoria única.
 */
@Injectable()
export class PasswordHasher implements OnModuleInit {
  private static readonly OPCIONES = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
  private hashFicticio!: string;

  async onModuleInit() {
    // Hash de una clave al azar: se usa cuando el email no existe, para que el login tarde lo mismo
    // y nadie pueda adivinar qué emails tienen cuenta midiendo el tiempo de respuesta.
    this.hashFicticio = await this.hashear(randomBytes(32).toString('hex'));
  }

  hashear(password: string): Promise<string> {
    return argon2.hash(password, PasswordHasher.OPCIONES);
  }

  /** Compara una contraseña con un hash. Con `hash` undefined compara contra el hash ficticio (y devuelve false). */
  async verificar(hash: string | undefined, password: string): Promise<boolean> {
    const coincide = await argon2.verify(hash ?? this.hashFicticio, password);
    return hash !== undefined && coincide;
  }
}
