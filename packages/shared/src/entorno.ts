// Validación de la configuración al arrancar (docs/adr/019-despliegue.md).
// En desarrollo cada servicio usa valores locales por defecto (localhost, guest:guest...) para que
// `pnpm dev` funcione sin configurar nada. En producción esos valores son un error: el servicio se
// niega a arrancar y dice QUÉ variable falta, en vez de fallar raro horas después.

/**
 * Contraseñas de desarrollo que están escritas en el repositorio (infra/docker-compose.yml y los .env.example).
 * Son públicas: en producción no pueden aparecer en ninguna variable.
 */
const SECRETOS_DE_DESARROLLO = ['delivery_secret_2026', 'delivery_minio_secret_2026', 'guest:guest'];

export function esProduccion(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production';
}

/**
 * Si `NODE_ENV=production`, exige que existan todas las variables `obligatorias` y que ninguna use una
 * contraseña de desarrollo. Lanza un único error con todos los problemas. Nunca muestra los valores.
 */
export function validarEntorno(servicio: string, env: NodeJS.ProcessEnv, obligatorias: string[]): void {
  if (!esProduccion(env)) return;
  const faltan = obligatorias.filter((nombre) => !env[nombre]?.trim());
  const inseguras = obligatorias.filter((nombre) => {
    const valor = env[nombre];
    return !!valor && SECRETOS_DE_DESARROLLO.some((s) => valor.includes(s));
  });
  if (faltan.length === 0 && inseguras.length === 0) return;
  const lineas = [`El servicio ${servicio} no puede arrancar en producción:`];
  if (faltan.length > 0) lineas.push(`  - faltan variables: ${faltan.join(', ')}`);
  if (inseguras.length > 0) lineas.push(`  - usan una contraseña de desarrollo del repositorio: ${inseguras.join(', ')}`);
  lineas.push('Revisa infra/produccion/.env.produccion.example.');
  throw new Error(lineas.join('\n'));
}
