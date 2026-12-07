import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [vue(), VitePWA({
    registerType: 'prompt', includeAssets: ['bread-badge.svg', 'bread-hero.svg', 'bread-hero.css', 'bread-icon-192.png', 'bread-icon-512.png'],
    manifest: { name: '佐佐佑佑长高记', short_name: '佐佐佑佑长高记', description: '给两个孩子的本地生长手账', lang: 'zh-CN', start_url: '.', scope: '.', display: 'standalone', background_color: '#fff9ed', theme_color: '#ce4637', icons: [{ src: 'bread-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: 'bread-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }] },
    workbox: { globPatterns: ['**/*.{js,css,html,svg,png,webp,json,webmanifest}'], navigateFallback: 'index.html', cleanupOutdatedCaches: true },
  })],
})
