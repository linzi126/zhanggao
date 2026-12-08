<script setup lang="ts">
/**
 * 头像裁剪：拖动照片移动位置，滑块（或双指）放大，让脸填满圆框。
 * 预览框里看到的圆形区域就是保存的头像（256×256）。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { defaultCrop, renderAvatar, sizeOf, type Decoded } from '../avatar'

const props = defineProps<{ image: Decoded }>()
const emit = defineEmits<{ done: [avatar: string]; cancel: [] }>()

const VIEW = 240 // 预览框边长（CSS px）
const canvas = ref<HTMLCanvasElement>()
const { w, h } = sizeOf(props.image)
const minSide = Math.max(32, Math.min(w, h) / 6) // 最多放大6倍
const maxSide = Math.min(w, h)
const start = defaultCrop(props.image)
const crop = ref({ ...start })
/** 滑块 0–100：0 = 整张短边，100 = 最大放大 */
const zoom = computed({
  get: () => Math.round(100 * Math.log(maxSide / crop.value.side) / Math.log(maxSide / minSide || 2)),
  set: v => setSide(maxSide / Math.pow(maxSide / minSide || 2, v / 100)),
})
const error = ref('')

function clamp(c: { x: number; y: number; side: number }) {
  const side = Math.min(maxSide, Math.max(minSide, c.side))
  return { side, x: Math.min(w - side, Math.max(0, c.x)), y: Math.min(h - side, Math.max(0, c.y)) }
}
/** 以预览框中心为基准缩放 */
function setSide(side: number, cx = crop.value.x + crop.value.side / 2, cy = crop.value.y + crop.value.side / 2) {
  crop.value = clamp({ side, x: cx - side / 2, y: cy - side / 2 }); draw()
}
function draw() {
  const el = canvas.value; if (!el) return
  const dpr = Math.min(3, window.devicePixelRatio || 1)
  el.width = el.height = Math.round(VIEW * dpr)
  const ctx = el.getContext('2d'); if (!ctx) return
  ctx.imageSmoothingQuality = 'high'
  const c = crop.value
  ctx.drawImage(props.image, c.x, c.y, c.side, c.side, 0, 0, el.width, el.height)
}

// 拖动与双指缩放（Pointer Events，手机和电脑通用）
const pointers = new Map<number, { x: number; y: number }>()
let pinch = 0
function down(e: PointerEvent) { (e.target as HTMLElement).setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = 0 }
function move(e: PointerEvent) {
  const last = pointers.get(e.pointerId); if (!last) return
  const scale = crop.value.side / VIEW
  if (pointers.size === 1) {
    crop.value = clamp({ ...crop.value, x: crop.value.x - (e.clientX - last.x) * scale, y: crop.value.y - (e.clientY - last.y) * scale }); draw()
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], dist = Math.hypot(a.x - b.x, a.y - b.y)
    if (pinch) setSide(crop.value.side * pinch / dist)
    pinch = dist
  }
}
function up(e: PointerEvent) { pointers.delete(e.pointerId); pinch = 0 }
function wheel(e: WheelEvent) { e.preventDefault(); setSide(crop.value.side * (e.deltaY > 0 ? 1.08 : 1 / 1.08)) }

function confirm() {
  try { emit('done', renderAvatar(props.image, crop.value)) } catch (e) { error.value = e instanceof Error ? e.message : '头像处理失败' }
}
function reset() { crop.value = { ...start }; draw() }

onMounted(draw)
onBeforeUnmount(() => { if ('close' in props.image) props.image.close() })
</script>

<template>
  <div class="cropper">
    <p class="cropper-tip">拖动照片、放大，让脸填满圆圈</p>
    <div class="cropper-frame" :style="{ width: `${VIEW}px`, height: `${VIEW}px` }">
      <canvas ref="canvas" class="cropper-canvas" aria-label="头像裁剪预览，拖动移动位置" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @wheel="wheel"></canvas>
      <div class="cropper-ring" aria-hidden="true"></div>
    </div>
    <label class="cropper-zoom">放大<input v-model.number="zoom" type="range" min="0" max="100" step="1" aria-label="放大头像"></label>
    <p v-if="error" class="danger-text" role="alert">{{ error }}</p>
    <div class="cropper-actions">
      <button type="button" class="button primary-button" @click="confirm">使用这张</button>
      <button type="button" class="text-button" @click="reset">还原</button>
      <button type="button" class="text-button" @click="emit('cancel')">取消</button>
    </div>
  </div>
</template>

<style scoped>
.cropper { display: grid; justify-items: center; gap: 10px; margin: 4px 0 16px; }
.cropper-tip { margin: 0; font-size: 13px; color: var(--muted); }
.cropper-frame { position: relative; border-radius: 18px; overflow: hidden; background: #0002; touch-action: none; max-width: 100%; }
.cropper-canvas { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
.cropper-canvas:active { cursor: grabbing; }
/* 圆圈外压暗：圆内就是头像 */
.cropper-ring { position: absolute; inset: 0; pointer-events: none; border-radius: 50%; box-shadow: 0 0 0 200px #0008; outline: 3px solid #fff; outline-offset: -3px; }
.cropper-zoom { white-space: nowrap; display: flex; align-items: center; gap: 10px; width: min(240px, 100%); margin: 0; font-size: 13px; }
.cropper-zoom input { margin: 0; min-height: 0; padding: 0; border: 0; background: none; accent-color: var(--green); }
.cropper-actions { display: flex; align-items: center; gap: 16px; }
</style>
