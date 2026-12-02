import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { handleFeedbackRequest } from './functions/api/feedback.ts';
import { resolveSiteTarget, SITE_URL } from './site.config.ts';
import {
  CURRENT_APP_VERSION,
  getVisibleReleaseNotes,
  type AppVersionManifest,
} from './src/data/changelog.ts';

function buildVersionManifest(): AppVersionManifest {
  const visibleReleases = getVisibleReleaseNotes();
  const latestRelease = visibleReleases[0] ?? null;

  return {
    version: latestRelease?.version ?? CURRENT_APP_VERSION,
    latestRelease,
    releases: visibleReleases,
  };
}

export default defineConfig(({ command }) => {
  const isBuild = command === 'build';
  const target = resolveSiteTarget(process.env.SITE_URL || SITE_URL);
  const versionManifest = buildVersionManifest();

  return {
    // Serve at root "/" in local dev preview; build for the configured path in production
    base: isBuild ? target.basePath : '/',
    define: {
      __APP_VERSION_MANIFEST__: JSON.stringify(versionManifest),
    },
    build: {
      outDir: target.outDir,
      emptyOutDir: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      // Local/Preview middleware for /api/feedback and /version.json
      {
        name: 'feedback-and-version-middleware',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const urlPath = req.url?.split('?')[0] ?? '';

            if (urlPath === '/version.json' || urlPath.endsWith('/version.json')) {
              const liveManifest = buildVersionManifest();
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
              res.end(JSON.stringify(liveManifest, null, 2));
              return;
            }

            if (urlPath !== '/api/feedback' && !urlPath.endsWith('/api/feedback')) {
              next();
              return;
            }

            if (req.method === 'OPTIONS') {
              res.statusCode = 204;
              res.end();
              return;
            }

            if (req.method !== 'POST') {
              res.statusCode = 405;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
              return;
            }

            let rawBody = '';
            req.on('data', (chunk) => {
              rawBody += chunk;
            });
            req.on('end', () => {
              const webReq = new Request(`http://localhost:3000${urlPath}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: rawBody,
              });

              void handleFeedbackRequest(webReq, {
                GITHUB_TOKEN: process.env.GITHUB_TOKEN,
                GITHUB_REPO: process.env.GITHUB_REPO,
                FEEDBACK_WEBHOOK_URL: process.env.FEEDBACK_WEBHOOK_URL,
                IS_LOCAL_DEV: 'true',
              })
                .then(async (webRes) => {
                  res.statusCode = webRes.status;
                  res.setHeader('Content-Type', 'application/json; charset=utf-8');
                  res.end(await webRes.text());
                })
                .catch((err) => {
                  res.statusCode = 500;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(
                    JSON.stringify({
                      ok: false,
                      error: err instanceof Error ? err.message : 'Internal Server Error',
                    })
                  );
                });
            });
          });
        },
      },
      // Prevent Vite 8 client WebSocket connection attempts in preview iframes where HMR/WS is disabled
      {
        name: 'disable-vite-client-ws',
        apply: 'serve',
        transform(code, id) {
          if (id.includes('vite/dist/client/client.mjs')) {
            return code.replace('await wsTransport.connect(handlers);', 'return;');
          }
        },
      },
      // Inject canonical and og:url metadata derived from site.config.ts during build
      {
        name: 'inject-site-url-meta',
        apply: 'build',
        transformIndexHtml() {
          return [
            {
              tag: 'link',
              attrs: { rel: 'canonical', href: target.canonicalUrl },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: { property: 'og:url', content: target.canonicalUrl },
              injectTo: 'head',
            },
          ];
        },
      },
      // Clean top-level dist/ before build, emit version.json manifest, and emit root redirect when hosted under a subpath
      {
        name: 'subpath-static-bundle',
        apply: 'build',
        buildStart(): void {
          const distRoot = path.resolve(process.cwd(), 'dist');
          if (fs.existsSync(distRoot)) {
            fs.rmSync(distRoot, { recursive: true, force: true });
          }
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distRoot = path.resolve(process.cwd(), 'dist');
          const outAbs = path.resolve(process.cwd(), target.outDir);
          const srcAssets = path.resolve(process.cwd(), 'src/assets');
          const distAssets = path.resolve(outAbs, 'src/assets');
          if (fs.existsSync(outAbs) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }

          // Emit version.json manifest so running clients can poll for new user-facing update announcements
          const versionJsonStr = JSON.stringify(versionManifest, null, 2);
          if (fs.existsSync(outAbs)) {
            fs.writeFileSync(path.join(outAbs, 'version.json'), versionJsonStr, 'utf8');
          }

          // When deploying under a subpath (e.g., /climateGuessr/), emit a root redirect and root version.json
          if (target.subpathDir) {
            fs.mkdirSync(distRoot, { recursive: true });
            fs.writeFileSync(path.join(distRoot, 'version.json'), versionJsonStr, 'utf8');

            const nojekyllSrc = path.resolve(process.cwd(), 'public/.nojekyll');
            const nojekyllDst = path.resolve(distRoot, '.nojekyll');
            if (fs.existsSync(nojekyllSrc) && !fs.existsSync(nojekyllDst)) {
              fs.copyFileSync(nojekyllSrc, nojekyllDst);
            }

            const rootRedirectHtml = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="refresh" content="0; url=${target.basePath}" />
    <link rel="canonical" href="${target.canonicalUrl}" />
    <title>Köppen Guessr</title>
  </head>
  <body>
    <script>window.location.replace('${target.basePath}');</script>
  </body>
</html>
`;
            fs.writeFileSync(path.join(distRoot, 'index.html'), rootRedirectHtml, 'utf8');
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(process.cwd(), '.'),
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: false,
      ws: false,
      watch: null,
    },
    preview: {
      port: 3000,
      host: '0.0.0.0',
    },
  };
});
