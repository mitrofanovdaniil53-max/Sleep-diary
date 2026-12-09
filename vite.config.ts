import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
  base:'./',
  plugins:[
    react(),
    VitePWA({
      registerType:'prompt',
      injectRegister:false,
      manifest:false,
      workbox:{globPatterns:['**/*.{js,css,html,svg,png,webmanifest}'],navigateFallback:'index.html',cleanupOutdatedCaches:true}
    })
  ],
  build:{target:'es2022',sourcemap:false}
});