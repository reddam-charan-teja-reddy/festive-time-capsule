import { statSync } from 'node:fs';
import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import { packageApi } from '../package-api.mjs';

describe('scripts/package-api.mjs', () => {
  it('builds a <512 MB ESM ZIP with root index.js, @aws-sdk/*, @festive/shared, and zero .node binaries', async () => {
    const zipPath = await packageApi({ skipNpmCi: false });
    const sizeBytes = statSync(zipPath).size;
    expect(sizeBytes).toBeGreaterThan(10_000);
    expect(sizeBytes).toBeLessThan(512 * 1024 * 1024);

    const zip = new AdmZip(zipPath);
    const entries = zip.getEntries().map((e) => e.entryName);

    expect(entries).toContain('index.js');
    expect(entries).toContain('package.json');
    expect(entries).toContain('dist/main.js');
    expect(entries).toContain('public/index.html');
    expect(entries).toContain('node_modules/@aws-sdk/client-dynamodb/package.json');
    expect(entries).toContain('node_modules/@festive/shared/dist/index.js');

    const pkgJson = JSON.parse(zip.readAsText('package.json')) as { type?: string };
    expect(pkgJson.type).toBe('module');

    const indexJs = zip.readAsText('index.js');
    expect(indexJs).toContain('./dist/main.js');

    const nativeBinaries = entries.filter((name) => name.endsWith('.node'));
    expect(nativeBinaries).toEqual([]);
  }, 240_000);
});
