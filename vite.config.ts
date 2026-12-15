import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import admin2faHandler from './api/admin/2fa';
import adminAuditHandler from './api/admin/audit';
import adminLoginHandler from './api/admin/login';
import adminPharmaciesHandler from './api/admin/pharmacies';
import authRegisterHandler from './api/auth/register';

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
          const envKeys = [
            'SUPABASE_URL',
            'VITE_SUPABASE_URL',
            'SUPABASE_SERVICE_ROLE_KEY',
            'SUPABASE_ANON_KEY',
            'VITE_SUPABASE_ANON_KEY',
            'SUPER_ADMIN_EMAIL',
            'VITE_SUPER_ADMIN_EMAIL',
            'SUPER_ADMIN_PASSWORD',
            'VITE_SUPER_ADMIN_PASSWORD',
            'JWT_SECRET',
            'TWO_FACTOR_ENCRYPTION_KEY',
          ];
          for (const key of envKeys) {
            if (!process.env[key] && env[key]) {
              process.env[key] = env[key];
            }
          }

          const wrapRes = (res: any) => {
            if (!res.status) {
              res.status = (code: number) => {
                res.statusCode = code;
                return res;
              };
            }
            if (!res.json) {
              res.json = (data: unknown) => {
                if (!res.headersSent) {
                  res.setHeader('Content-Type', 'application/json');
                }
                res.end(JSON.stringify(data));
                return res;
              };
            }
            return res;
          };

          server.middlewares.use((_req: any, res: any, next: () => void) => {
            res.setHeader(
              'Strict-Transport-Security',
              'max-age=63072000; includeSubDomains; preload'
            );
            res.setHeader('X-Frame-Options', 'DENY');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader(
              'Referrer-Policy',
              'strict-origin-when-cross-origin'
            );
            res.setHeader(
              'Permissions-Policy',
              'camera=(), microphone=(), geolocation=(self)'
            );
            res.setHeader(
              'Content-Security-Policy',
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https: wss: data: blob:; worker-src 'self' blob:; frame-ancestors 'none';"
            );
            next();
          });

          server.middlewares.use('/api/admin/login', async (req: any, res: any) => {
            await adminLoginHandler(req, wrapRes(res));
          });

          server.middlewares.use('/api/admin/2fa', async (req: any, res: any) => {
            await admin2faHandler(req, wrapRes(res));
          });

          server.middlewares.use('/api/admin/audit', async (req: any, res: any) => {
            await adminAuditHandler(req, wrapRes(res));
          });

          server.middlewares.use('/api/admin/pharmacies', async (req: any, res: any) => {
            await adminPharmaciesHandler(req, wrapRes(res));
          });

          server.middlewares.use('/api/auth/register', async (req: any, res: any) => {
            await authRegisterHandler(req, wrapRes(res));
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
