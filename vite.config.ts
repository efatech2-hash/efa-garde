import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    define: {
      'process.env.WHATSAPP_NUMBER': JSON.stringify(
        env.VITE_WHATSAPP_NUMBER || env.WHATSAPP_NUMBER || process.env.VITE_WHATSAPP_NUMBER || process.env.WHATSAPP_NUMBER || '22896100972'
      ),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        manifestFilename: 'manifest.json',
        includeAssets: [
          'favicon.ico',
          'favicon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-192x192.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'EFA Garde',
          short_name: 'EFA Garde',
          description: 'Application EFA Garde',
          theme_color: '#0b5cb5',
          background_color: '#ffffff',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          orientation: 'portrait-primary',
          lang: 'fr',
          categories: ['medical', 'health', 'navigation'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/\.well-known\//],
          runtimeCaching: [
            {
              // Never cache or interfere with Supabase Auth, REST, Storage, or Realtime
              urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              // Never cache internal API endpoints
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              // Cache Google Fonts stylesheets
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
            {
              // Cache Google Fonts webfont files
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                cacheableResponse: {
                  statuses: [0, 200],
                },
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
            {
              // Cache Leaflet CSS/assets from unpkg
              urlPattern: /^https:\/\/unpkg\.com\/leaflet.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'leaflet-assets',
                cacheableResponse: {
                  statuses: [0, 200],
                },
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'admin-login-dev-middleware',
        configureServer(server) {
          server.middlewares.use('/api/admin/login', async (req: any, res: any) => {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

            if (req.method === 'OPTIONS') {
              res.statusCode = 200;
              res.end();
              return;
            }

            const expectedEmail = String(
              env.SUPER_ADMIN_EMAIL ||
                env.VITE_SUPER_ADMIN_EMAIL ||
                process.env.SUPER_ADMIN_EMAIL ||
                process.env.VITE_SUPER_ADMIN_EMAIL ||
                ''
            )
              .trim()
              .toLowerCase();

            const expectedPassword = String(
              env.SUPER_ADMIN_PASSWORD ||
                env.VITE_SUPER_ADMIN_PASSWORD ||
                process.env.SUPER_ADMIN_PASSWORD ||
                process.env.VITE_SUPER_ADMIN_PASSWORD ||
                ''
            ).trim();

            if (!expectedEmail || !expectedPassword) {
              res.statusCode = 503;
              res.end(
                JSON.stringify({
                  success: false,
                  error:
                    'Configuration Super Admin manquante sur le serveur (SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD).',
                })
              );
              return;
            }

            const jwtSecret =
              (env.JWT_SECRET || process.env.JWT_SECRET || '').trim() ||
              crypto
                .createHash('sha256')
                .update(`${expectedPassword}:efa-garde-admin-jwt`)
                .digest('hex');

            const b64u = (input: string | Buffer) =>
              Buffer.from(input)
                .toString('base64')
                .replace(/\+/g, '-')
                .replace(/\//g, '_')
                .replace(/=+$/, '');

            const safeEq = (a: string, b: string) =>
              crypto.timingSafeEqual(
                crypto.createHash('sha256').update(a).digest(),
                crypto.createHash('sha256').update(b).digest()
              );

            if (req.method === 'GET') {
              const authHeader = String(req.headers?.authorization || '');
              const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
              const parts = bearer.split('.');
              let ok = false;
              if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
                const expSig = b64u(
                  crypto.createHmac('sha256', jwtSecret).update(`${parts[0]}.${parts[1]}`).digest()
                );
                if (safeEq(parts[2], expSig)) {
                  try {
                    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
                    const payloadObj = JSON.parse(
                      Buffer.from(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='), 'base64').toString('utf8')
                    );
                    ok =
                      payloadObj?.role === 'super_admin' &&
                      payloadObj?.sub === 'super_admin' &&
                      typeof payloadObj?.exp === 'number' &&
                      payloadObj.exp > Math.floor(Date.now() / 1000);
                  } catch {
                    ok = false;
                  }
                }
              }
              res.statusCode = ok ? 200 : 401;
              res.end(JSON.stringify({ success: ok }));
              return;
            }

            if (req.method !== 'POST') {
              res.statusCode = 405;
              res.end(JSON.stringify({ success: false, error: 'Méthode non autorisée. Utilisez POST.' }));
              return;
            }

            const buffers: Buffer[] = [];
            for await (const chunk of req) {
              buffers.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
            }
            const raw = Buffer.concat(buffers).toString('utf-8');
            let body: any = {};
            try {
              body = JSON.parse(raw);
            } catch {
              body = {};
            }

            const reqEmail = String(body.email || '').trim().toLowerCase();
            const reqPassword = String(body.password || '').trim();

            if (reqEmail && reqPassword && safeEq(reqEmail, expectedEmail) && safeEq(reqPassword, expectedPassword)) {
              const now = Math.floor(Date.now() / 1000);
              const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
              const payload = b64u(
                JSON.stringify({
                  sub: 'super_admin',
                  email: reqEmail,
                  role: 'super_admin',
                  iat: now,
                  exp: now + 86400,
                })
              );
              const sig = b64u(
                crypto.createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest()
              );
              const token = `${header}.${payload}.${sig}`;

              res.statusCode = 200;
              res.end(
                JSON.stringify({
                  success: true,
                  message: 'Authentification Super Admin réussie.',
                  token,
                  super_admin_token: token,
                  redirect: '/#/efa-admin',
                })
              );
            } else {
              res.statusCode = 401;
              res.end(
                JSON.stringify({
                  success: false,
                  error: 'Identifiants Super Admin invalides. Accès strictement réservé.',
                })
              );
            }
          });
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve('.'),
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
