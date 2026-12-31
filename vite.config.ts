import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {execFile} from 'child_process';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function collectDesktopBundleFiles(rootDir: string): string[] {
  const results: string[] = [];

  function walk(currentDir: string, relPrefix: string) {
    if (!fs.existsSync(currentDir)) return;
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (rel === 'apk' || rel === 'desktop-bundle') continue;
        walk(path.join(currentDir, entry.name), rel);
      } else if (entry.isFile()) {
        if (rel === 'desktop-manifest.json' || rel === 'desktop-bundle.pak') continue;
        if (
          rel.startsWith('assets/aistudio/image_') &&
          rel.endsWith('.png') &&
          rel !== 'assets/aistudio/image_e44e7100.png'
        ) {
          continue;
        }
        results.push(rel);
      }
    }
  }

  walk(rootDir, '');
  return results.sort();
}

function buildMpk1BufferFromDist(distDir: string, relFiles: string[]): Buffer {
  const entries = relFiles.map((relPath) => {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const pathBuf = Buffer.from(cleanRel, 'utf8');
    if (pathBuf.length > 0xffff) {
      throw new Error(`Caminho muito longo no pacote MPK1: ${cleanRel}`);
    }
    const dataBuf = fs.readFileSync(path.join(distDir, cleanRel));
    return {pathBuf, dataBuf};
  });

  let totalBytes = 8;
  for (const item of entries) {
    totalBytes += 2 + item.pathBuf.length + 4 + item.dataBuf.length;
  }

  const out = Buffer.allocUnsafe(totalBytes);
  out[0] = 0x4d; // 'M'
  out[1] = 0x50; // 'P'
  out[2] = 0x4b; // 'K'
  out[3] = 0x31; // '1'
  out.writeInt32LE(entries.length, 4);

  let offset = 8;
  for (const item of entries) {
    out.writeUInt16LE(item.pathBuf.length, offset);
    offset += 2;
    item.pathBuf.copy(out, offset);
    offset += item.pathBuf.length;
    out.writeInt32LE(item.dataBuf.length, offset);
    offset += 4;
    item.dataBuf.copy(out, offset);
    offset += item.dataBuf.length;
  }
  return out;
}

export default defineConfig(() => {
  const appBuildVersion = process.env.APP_BUILD_VERSION || String(Date.now());

  return {
    define: {
      __APP_BUILD_VERSION__: JSON.stringify(appBuildVersion),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(
              path.join(distDir, 'version.json'),
              JSON.stringify({ version: appBuildVersion }),
              'utf8'
            );
          }
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const apkDistDir = path.resolve(__dirname, 'colaborador-apk/dist');
          const outApkDir = path.resolve(distDir, 'apk');
          if (fs.existsSync(distDir) && fs.existsSync(apkDistDir)) {
            fs.cpSync(apkDistDir, outApkDir, {recursive: true, force: true});
          }
          if (fs.existsSync(distDir)) {
            const files = collectDesktopBundleFiles(distDir);
            fs.writeFileSync(
              path.join(distDir, 'desktop-manifest.json'),
              JSON.stringify({ version: appBuildVersion, usePrefix: false, files }),
              'utf8'
            );
            const pakBuf = buildMpk1BufferFromDist(distDir, files);
            fs.writeFileSync(path.join(distDir, 'desktop-bundle.pak'), pakBuf);
          }
        },
      },
      {
        name: 'serve-colaborador-apk-preview',
        configureServer(server) {
          const distDir = path.resolve(__dirname, 'dist');
          const apkDist = path.resolve(__dirname, 'colaborador-apk/dist');
          const mimeTypes: Record<string, string> = {
            '.html': 'text/html; charset=utf-8',
            '.js': 'application/javascript; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.svg': 'image/svg+xml',
            '.json': 'application/json; charset=utf-8',
            '.woff2': 'font/woff2',
          };
          let pendingBuildPromise: Promise<void> | null = null;
          const ensureDistBuilt = (): Promise<void> => {
            if (fs.existsSync(path.join(distDir, 'index.html'))) {
              return Promise.resolve();
            }
            if (!pendingBuildPromise) {
              pendingBuildPromise = new Promise<void>((resolve, reject) => {
                execFile(
                  process.platform === 'win32' ? 'npm.cmd' : 'npm',
                  ['run', 'build'],
                  { cwd: __dirname, timeout: 120_000 },
                  (err, _stdout, stderr) => {
                    pendingBuildPromise = null;
                    if (err) {
                      reject(new Error(stderr || err.message || 'Falha ao executar build.'));
                      return;
                    }
                    resolve();
                  }
                );
              });
            }
            return pendingBuildPromise;
          };

          server.middlewares.use((req, res, next) => {
            const rawUrl = req.url?.split('?')[0] || '';
            if (rawUrl === '/version.json') {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(JSON.stringify({ version: appBuildVersion }));
              return;
            }
            if (rawUrl === '/desktop-bundle.pak') {
              void ensureDistBuilt()
                .then(() => {
                  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
                    res.statusCode = 500;
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.end(JSON.stringify({ error: 'Build dist/ não foi gerado.' }));
                    return;
                  }
                  const files = collectDesktopBundleFiles(distDir);
                  const pakPath = path.join(distDir, 'desktop-bundle.pak');
                  const pakBuf = fs.existsSync(pakPath)
                    ? fs.readFileSync(pakPath)
                    : buildMpk1BufferFromDist(distDir, files);
                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'application/octet-stream');
                  res.setHeader('Cache-Control', 'no-store');
                  res.setHeader('X-Mpk1-Count', String(files.length));
                  res.end(pakBuf);
                })
                .catch((err: unknown) => {
                  const message =
                    err instanceof Error ? err.message : 'Erro ao empacotar o sistema.';
                  res.statusCode = 500;
                  res.setHeader('Content-Type', 'application/json; charset=utf-8');
                  res.end(JSON.stringify({ error: message }));
                });
              return;
            }
            if (rawUrl === '/desktop-manifest.json') {
              void ensureDistBuilt()
                .then(() => {
                  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
                    res.statusCode = 500;
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.end(JSON.stringify({ error: 'Build dist/ não foi gerado.' }));
                    return;
                  }
                  const files = collectDesktopBundleFiles(distDir);
                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'application/json; charset=utf-8');
                  res.setHeader('Cache-Control', 'no-store');
                  res.end(JSON.stringify({ version: appBuildVersion, usePrefix: true, files }));
                })
                .catch((err: unknown) => {
                  const message =
                    err instanceof Error ? err.message : 'Erro ao compilar o pacote web.';
                  res.statusCode = 500;
                  res.setHeader('Content-Type', 'application/json; charset=utf-8');
                  res.end(JSON.stringify({ error: message }));
                });
              return;
            }
            if (rawUrl.startsWith('/desktop-bundle/')) {
              const rel = decodeURIComponent(rawUrl.slice('/desktop-bundle/'.length));
              const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
              const target = path.join(distDir, safeRel);
              if (!target.startsWith(distDir) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
                res.statusCode = 404;
                res.end('Not found');
                return;
              }
              const ext = path.extname(target).toLowerCase();
              res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
              res.setHeader('Cache-Control', 'no-store');
              fs.createReadStream(target).pipe(res);
              return;
            }
            if (rawUrl === '/apk') {
              res.statusCode = 302;
              res.setHeader('Location', '/apk/');
              res.end();
              return;
            }
            if (!rawUrl.startsWith('/apk/')) {
              next();
              return;
            }
            const rel = rawUrl.slice('/apk/'.length) || 'index.html';
            const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
            let target = path.join(apkDist, safeRel);
            if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
              target = path.join(apkDist, 'index.html');
            }
            if (!fs.existsSync(target)) {
              next();
              return;
            }
            const ext = path.extname(target).toLowerCase();
            res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
            fs.createReadStream(target).pipe(res);
          });
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
