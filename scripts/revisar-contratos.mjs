#!/usr/bin/env node
// Revisa los contratos de /contracts (YAML válido, $ref que existen, JSON Schema válido, versiones).
// Lo corre CI en cada push; en local: `pnpm contratos:revisar`. Sale con código 1 si encuentra algo.
// Usa la versión compilada de @delivery/shared (se compila sola con `pnpm install`).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { revisarContratos } = require(path.join(ROOT, 'packages/shared/dist/revisar-contratos.js'));

const hallazgos = revisarContratos(path.join(ROOT, 'contracts'));
if (hallazgos.length === 0) {
  console.log('✓ Contratos sanos: YAML, $ref, esquemas y versiones.');
  process.exit(0);
}
for (const h of hallazgos) {
  const linea = `contracts/${h.archivo}${h.ubicacion ? ` → ${h.ubicacion}` : ''}: ${h.mensaje}`;
  // En GitHub Actions, "::error file=...::" lo marca en el archivo del pull request.
  console.log(process.env.GITHUB_ACTIONS ? `::error file=contracts/${h.archivo}::${linea}` : `✗ ${linea}`);
}
console.log(`\n${hallazgos.length} problema(s) en los contratos.`);
process.exit(1);
