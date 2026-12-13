// Creates src/environments/environment.ts from environment.example.ts if it does not exist yet,
// so a fresh clone builds without secrets. Never overwrites an existing environment.ts.
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const envDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'environments');
const target = join(envDir, 'environment.ts');

if (!existsSync(target)) {
  copyFileSync(join(envDir, 'environment.example.ts'), target);
  console.log('Created src/environments/environment.ts from environment.example.ts (git-ignored, fill in your keys there).');
}
