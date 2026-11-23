import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const isVitest = Boolean(process.env.VITEST);

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? './',
  plugins: isVitest
    ? []
    : [
        VitePWA({
          registerType: 'autoUpdate',
          includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'samples/**/*'],
          manifest: {
            name: 'Strudel Block Studio',
            short_name: 'Block Studio',
            description: 'Zero-typing pastel visual music studio powered by Strudel and Blockly.',
            theme_color: '#fbf8f3',
            background_color: '#fbf8f3',
            display: 'standalone',
            scope: './',
            start_url: './',
            icons: [
              {
                src: 'icon-192.png',
                sizes: '192x192',
                type: 'image/png',
              },
              {
                src: 'icon-512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any maskable',
              },
              {
                src: 'icon.svg',
                sizes: 'any',
                type: 'image/svg+xml',
              },
            ],
          },
          workbox: {
            globPatterns: ['**/*.{js,css,html,svg,png,ico,wav,json}'],
            maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          },
        }),
      ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-blockly', test: /node_modules[\\/]blockly/ },
            {
              name: 'vendor-strudel',
              test: /node_modules[\\/](@strudel|superdough|@kabelsalat|fraction\.js)/,
            },
          ],
        },
      },
    },
  },
  test: {
    server: {
      deps: {
        inline: [/@strudel/, /@kabelsalat/],
      },
    },
  },
});
