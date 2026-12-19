import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {buildNetlifyRedirectsContent} from './src/lib/deployment/netlifyProxy.ts';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ and generates ordered Netlify _redirects rules.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const rootDir = import.meta.dirname;
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          // Strip local chat attachment screenshots so they are never shipped in production builds.
          const distAiStudioAssets = path.join(distDir, 'assets', 'aistudio');
          if (fs.existsSync(distAiStudioAssets)) {
            fs.rmSync(distAiStudioAssets, {recursive: true, force: true});
          }
          // Write ordered Netlify _redirects (/api/* proxy above /* SPA catch-all when RENDER_BACKEND_URL is set).
          if (fs.existsSync(distDir)) {
            const backendUrl = process.env.RENDER_BACKEND_URL || process.env.VITE_BACKEND_URL;
            const redirectsContent = buildNetlifyRedirectsContent(backendUrl);
            fs.writeFileSync(path.join(distDir, '_redirects'), redirectsContent, 'utf8');
          }
        },
      },
    ],
    build: {
      sourcemap: false,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-vendor',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 50,
              },
              {
                name: 'motion-vendor',
                test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/,
                priority: 40,
              },
              {
                name: 'validation-vendor',
                test: /node_modules[\\/]zod[\\/]/,
                priority: 40,
              },
              {
                name: 'firebase-core',
                test: /node_modules[\\/](firebase[\\/](app|auth|app-check|storage)|@firebase[\\/](app|app-types|app-compat|auth|auth-interop-types|auth-types|app-check|app-check-interop-types|app-check-types|component|logger|storage|storage-types|util)|idb|tslib)[\\/]/,
                priority: 30,
              },
              {
                name: 'firebase-firestore',
                test: /node_modules[\\/](firebase[\\/]firestore|@firebase[\\/]firestore|@firebase[\\/]firestore-types|@firebase[\\/]webchannel-wrapper|re2js)[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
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
