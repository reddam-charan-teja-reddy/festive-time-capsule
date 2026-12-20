import { execSync } from 'node:child_process';
import {
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZipArchive } from 'archiver';

const MAX_ZIP_BYTES = 512 * 1024 * 1024;
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT_DIR = resolve(__dirname, '..');

function findNativeAddons(dir, results = []) {
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      findNativeAddons(full, results);
    } else if (entry.name.endsWith('.node')) {
      results.push(full);
    }
  }
  return results;
}

function zipDirectory(sourceDir, outZipPath) {
  return new Promise((resolveZip, rejectZip) => {
    const output = createWriteStream(outZipPath);
    const archive = new ZipArchive({ zlib: { level: 6 } });

    output.on('close', () => resolveZip(archive.pointer()));
    output.on('error', rejectZip);
    archive.on('error', rejectZip);

    archive.pipe(output);
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

export async function packageApi(options = {}) {
  const apiDir = join(ROOT_DIR, 'apps', 'api');
  const sharedDir = join(ROOT_DIR, 'packages', 'shared');
  const webDistDir = options.frontendDistDir ?? join(ROOT_DIR, 'apps', 'web', 'dist');
  const bundleDir = join(apiDir, 'dist-bundle');
  const stageDir = join(bundleDir, 'stage');
  const outZipPath = join(bundleDir, 'api-bundle.zip');

  // 1. Build packages/shared and apps/api via tsc (preserving emitDecoratorMetadata)
  execSync('npm run build:shared', { cwd: ROOT_DIR, stdio: 'inherit' });
  execSync('npm run build:api', { cwd: ROOT_DIR, stdio: 'inherit' });

  // 2. Prepare clean staging directory
  rmSync(bundleDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });

  cpSync(join(apiDir, 'dist'), join(stageDir, 'dist'), { recursive: true });
  writeFileSync(join(stageDir, 'index.js'), "import './dist/main.js';\n", 'utf8');

  if (options.includeFrontend !== false && existsSync(join(webDistDir, 'index.html'))) {
    cpSync(webDistDir, join(stageDir, 'public'), { recursive: true });
  }

  const apiPkg = JSON.parse(readFileSync(join(apiDir, 'package.json'), 'utf8'));
  const sharedPkg = JSON.parse(readFileSync(join(sharedDir, 'package.json'), 'utf8'));

  const prodDeps = { ...(apiPkg.dependencies ?? {}) };
  delete prodDeps['@festive/shared'];
  for (const [dep, ver] of Object.entries(sharedPkg.dependencies ?? {})) {
    if (!prodDeps[dep]) {
      prodDeps[dep] = ver;
    }
  }

  const stagePkg = {
    name: apiPkg.name,
    version: apiPkg.version,
    private: true,
    type: 'module',
    main: './index.js',
    scripts: { start: 'node index.js' },
    dependencies: prodDeps,
  };
  writeFileSync(
    join(stageDir, 'package.json'),
    JSON.stringify(stagePkg, null, 2) + '\n',
    'utf8',
  );

  // 3. Install pruned pure-JS production node_modules (including @aws-sdk/*)
  if (!options.skipNpmCi) {
    execSync(
      'npm install --omit=dev --os=linux --no-optional --prefer-offline --no-audit --no-fund --ignore-scripts',
      { cwd: stageDir, stdio: 'inherit' },
    );
    rmSync(join(stageDir, 'package-lock.json'), { force: true });
    rmSync(join(stageDir, 'node_modules', '.package-lock.json'), { force: true });
  }

  // 4. Copy compiled @festive/shared into stage/node_modules/@festive/shared
  const stagedSharedDir = join(stageDir, 'node_modules', '@festive', 'shared');
  mkdirSync(stagedSharedDir, { recursive: true });
  writeFileSync(
    join(stagedSharedDir, 'package.json'),
    JSON.stringify(
      {
        name: sharedPkg.name,
        version: sharedPkg.version,
        private: true,
        type: 'module',
        main: './dist/index.js',
        types: './dist/index.d.ts',
        exports: sharedPkg.exports,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  cpSync(join(sharedDir, 'dist'), join(stagedSharedDir, 'dist'), {
    recursive: true,
  });

  // 5. Security & runtime binary check: zero .node native binaries
  const nativeAddons = findNativeAddons(stageDir);
  if (nativeAddons.length > 0) {
    throw new Error(
      `Found prohibited native .node binaries in Lambda bundle: ${nativeAddons.join(', ')}`,
    );
  }

  // 6. Zip stageDir -> api-bundle.zip and verify size < 512 MB
  await zipDirectory(stageDir, outZipPath);
  const zipSize = statSync(outZipPath).size;
  if (zipSize >= MAX_ZIP_BYTES) {
    throw new Error(
      `Lambda Web Function ZIP (${zipSize} bytes) exceeds 512 MB limit`,
    );
  }

  console.log(
    `[package-api] Built ${outZipPath} (${(zipSize / (1024 * 1024)).toFixed(2)} MB)`,
  );
  return outZipPath;
}

const isDirect =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)).toLowerCase() ===
    resolve(process.argv[1]).toLowerCase();

if (isDirect) {
  packageApi().catch((err) => {
    console.error('[package-api] Failed:', err);
    process.exit(1);
  });
}
