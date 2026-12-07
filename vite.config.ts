import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [vue(), VitePWA({
    registerType: 'prompt', includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
    manifest: { name: '小树生长 · GrowUp', short_name: '小树生长', description: '给两个孩子的本地生长手账', lang: 'zh-CN', start_url: '.', scope: '.', display: 'standalone', background_color: '#f6f7f2', theme_color: '#17675c', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }] },
    workbox: { globPatterns: ['**/*.{js,css,html,svg,png,json,webmanifest}'], navigateFallback: 'index.html', cleanupOutdatedCaches: true },
  })],
})
