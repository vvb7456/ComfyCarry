<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'

defineOptions({ name: 'ImagePanZoomStage' })

const STAGE_DRAG_THRESHOLD_PX = 3

const props = withDefaults(defineProps<{
  src: string
  alt: string
  isSvg?: boolean
}>(), {
  isSvg: false,
})

const emit = defineEmits<{
  info: [payload: { width: number; height: number }]
  error: []
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const stageRef = ref<HTMLDivElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)

const stageWidth = ref(0)
const stageHeight = ref(0)
const imageWidth = ref(0)
const imageHeight = ref(0)
const zoom = ref(1)
const loaded = ref(false)

type GestureStatus = 'idle' | 'panning' | 'suppress-click'
const gestureStatus = ref<GestureStatus>('idle')
let panPointerId: number | null = null
let panMoved = false
let panX = 0
let panY = 0
const dragOrigin = { x: 0, y: 0 }

const fit = computed(() => {
  if (!imageWidth.value || !imageHeight.value || !stageWidth.value || !stageHeight.value) return 1
  return Math.min(
    props.isSvg ? Infinity : 1,
    Math.max(1, stageWidth.value - 48) / imageWidth.value,
    Math.max(1, stageHeight.value - 48) / imageHeight.value,
  )
})

const minZoom = computed(() => Math.min(0.25, 1 / (fit.value || 1)))
const maxZoom = computed(() => Math.max(8, 1 / (fit.value || 1)))
const isZoomed = computed(() => zoom.value > 1.001)
const actualScalePercent = computed(() => Math.round(zoom.value * fit.value * 100))
const isAtOneToOne = computed(() => {
  const target = 1 / (fit.value || 1)
  return Math.abs(zoom.value - target) < 0.02
})

const imageCursor = computed(() => {
  if (!loaded.value) return 'default'
  if (gestureStatus.value === 'panning') return 'grabbing'
  if (isZoomed.value) return 'grab'
  return fit.value < 0.99 ? 'zoom-in' : 'default'
})

function boundPan(offset: number, dim: number): number {
  const limit = Math.max(0, (dim * fit.value * (zoom.value - 1)) / 2)
  return Math.max(-limit, Math.min(limit, offset))
}

function paintTransform(): void {
  const el = imgRef.value
  if (!el) return
  el.style.transform = `translate(-50%, -50%) translate(${panX}px, ${panY}px) scale(${zoom.value})`
}

function applyPan(left: number, top: number): void {
  panX = boundPan(left, imageWidth.value)
  panY = boundPan(top, imageHeight.value)
  paintTransform()
}

function releaseActiveCapture(): void {
  if (panPointerId !== null && imgRef.value?.hasPointerCapture(panPointerId)) {
    try {
      imgRef.value.releasePointerCapture(panPointerId)
    } catch {
      // 忽略已释放的 pointer capture
    }
  }
  panPointerId = null
  panMoved = false
}

function setZoom(nextZoom: number, left: number, top: number): void {
  const clamped = Math.max(minZoom.value, Math.min(maxZoom.value, nextZoom))
  zoom.value = clamped
  applyPan(left, top)
  if (clamped <= 1 && gestureStatus.value === 'panning') {
    releaseActiveCapture()
    gestureStatus.value = 'idle'
  }
}

function resetFit(): void {
  setZoom(1, 0, 0)
}

function toggleFitOrActual(clientX?: number, clientY?: number): void {
  if (!loaded.value) return
  if (Math.abs(zoom.value - 1) > 0.02) {
    resetFit()
    return
  }
  const oneToOne = 1 / (fit.value || 1)
  const target = Math.abs(oneToOne - 1) > 0.05 ? oneToOne : 2
  if (clientX !== undefined && clientY !== undefined) {
    zoomAt(target, clientX, clientY)
  } else {
    setZoom(target, 0, 0)
  }
}

function zoomAt(targetZoom: number, clientX: number, clientY: number): void {
  const stage = stageRef.value
  if (!stage) return
  const rect = stage.getBoundingClientRect()
  const next = Math.max(minZoom.value, Math.min(maxZoom.value, targetZoom))
  const ratio = next / (zoom.value || 1)
  const anchorX = clientX - rect.left - rect.width / 2
  const anchorY = clientY - rect.top - rect.height / 2
  setZoom(next, anchorX - (anchorX - panX) * ratio, anchorY - (anchorY - panY) * ratio)
}

function zoomBy(factor: number): void {
  const stage = stageRef.value
  if (!stage) return
  const rect = stage.getBoundingClientRect()
  zoomAt(zoom.value * factor, rect.left + rect.width / 2, rect.top + rect.height / 2)
}

function handleWheel(event: WheelEvent): void {
  if (!loaded.value || !imageWidth.value) return
  event.preventDefault()
  event.stopPropagation()

  const unit = ([1, 16, stageHeight.value || 400][event.deltaMode] ?? 1)
  const factor = event.ctrlKey
    ? Math.exp((-event.deltaY * unit) / 100)
    : Math.exp((-event.deltaY * unit) / 300)
  zoomAt(zoom.value * factor, event.clientX, event.clientY)
}

function handlePointerDown(event: PointerEvent): void {
  if (gestureStatus.value === 'panning' && panPointerId !== event.pointerId) return
  if (event.isPrimary && event.button === 0 && isZoomed.value) {
    gestureStatus.value = 'panning'
    panPointerId = event.pointerId
    panMoved = false
    dragOrigin.x = event.clientX
    dragOrigin.y = event.clientY
    imgRef.value?.setPointerCapture(event.pointerId)
    return
  }
  if (gestureStatus.value === 'suppress-click') {
    gestureStatus.value = 'idle'
  }
}

function handlePointerMove(event: PointerEvent): void {
  if (gestureStatus.value !== 'panning' || panPointerId !== event.pointerId) return
  if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
    handlePointerCancel(event)
    return
  }
  const dx = event.clientX - dragOrigin.x
  const dy = event.clientY - dragOrigin.y
  if (dx === 0 && dy === 0) return

  if (!panMoved) {
    if (Math.hypot(dx, dy) < STAGE_DRAG_THRESHOLD_PX) return
    panMoved = true
  }

  dragOrigin.x = event.clientX
  dragOrigin.y = event.clientY
  applyPan(panX + dx, panY + dy)
}

function handlePointerUp(event: PointerEvent): void {
  if (gestureStatus.value !== 'panning' || panPointerId !== event.pointerId) return
  const moved = panMoved
  releaseActiveCapture()
  gestureStatus.value = moved ? 'suppress-click' : 'idle'
}

function handlePointerCancel(event: PointerEvent): void {
  if (gestureStatus.value !== 'panning' || panPointerId !== event.pointerId) return
  releaseActiveCapture()
  gestureStatus.value = 'idle'
}

function handleImageClick(event: MouseEvent): void {
  if (gestureStatus.value === 'suppress-click') {
    gestureStatus.value = 'idle'
    return
  }
  toggleFitOrActual(event.clientX, event.clientY)
}

function handleLoad(event: Event): void {
  const el = event.currentTarget as HTMLImageElement | null
  if (!el) return
  const w = el.naturalWidth || el.width || el.clientWidth || 300
  const h = el.naturalHeight || el.height || el.clientHeight || 150
  imageWidth.value = w
  imageHeight.value = h
  stageWidth.value = stageRef.value?.clientWidth ?? 0
  stageHeight.value = stageRef.value?.clientHeight ?? 0
  loaded.value = true
  applyPan(panX, panY)
  emit('info', { width: w, height: h })
}

function handleError(): void {
  loaded.value = false
  emit('error')
}

watch(
  () => props.src,
  () => {
    loaded.value = false
    imageWidth.value = 0
    imageHeight.value = 0
    zoom.value = 1
    panX = 0
    panY = 0
    releaseActiveCapture()
    gestureStatus.value = 'idle'
  },
)

let resizeObserver: ResizeObserver | undefined

onMounted(() => {
  const stage = stageRef.value
  if (stage && typeof ResizeObserver !== 'undefined') {
    stageWidth.value = stage.clientWidth
    stageHeight.value = stage.clientHeight
    resizeObserver = new ResizeObserver(() => {
      if (!stageRef.value) return
      stageWidth.value = stageRef.value.clientWidth
      stageHeight.value = stageRef.value.clientHeight
      applyPan(panX, panY)
    })
    resizeObserver.observe(stage)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = undefined
  releaseActiveCapture()
})
</script>

<template>
  <div
    ref="stageRef"
    class="image-stage"
    @wheel.prevent="handleWheel"
  >
    <img
      ref="imgRef"
      class="image-stage-media"
      :src="props.src"
      :alt="props.alt"
      draggable="false"
      :style="{
        width: imageWidth ? `${imageWidth * fit}px` : undefined,
        height: imageHeight ? `${imageHeight * fit}px` : undefined,
        cursor: imageCursor,
        touchAction: isZoomed ? 'none' : 'auto',
      }"
      @load="handleLoad"
      @error="handleError"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="handlePointerCancel"
      @lostpointercapture="handlePointerCancel"
      @click="handleImageClick"
    />

    <div v-if="!loaded" class="image-stage-loading" role="status">
      <MsIcon name="progress_activity" size="md" class="is-spin" color="var(--t3)" />
    </div>

    <div class="image-stage-controls">
      <button
        type="button"
        class="img-ctrl-btn"
        :disabled="!loaded || zoom <= minZoom"
        :title="isZh ? '缩小' : 'Zoom out'"
        :aria-label="isZh ? '缩小' : 'Zoom out'"
        @click="zoomBy(1 / 1.25)"
      >
        <span class="img-ctrl-glyph">−</span>
      </button>

      <span class="img-ctrl-pct">{{ actualScalePercent }}%</span>

      <button
        type="button"
        class="img-ctrl-btn"
        :disabled="!loaded || zoom >= maxZoom"
        :title="isZh ? '放大' : 'Zoom in'"
        :aria-label="isZh ? '放大' : 'Zoom in'"
        @click="zoomBy(1.25)"
      >
        <span class="img-ctrl-glyph">+</span>
      </button>

      <span class="img-ctrl-sep" />

      <button
        type="button"
        class="img-ctrl-btn is-text"
        :class="{ 'is-active': !isZoomed }"
        :disabled="!loaded"
        :title="isZh ? '适应窗口' : 'Fit to view'"
        @click="resetFit"
      >
        <MsIcon name="fit_screen" size="xxs" />
        <span>Fit</span>
      </button>

      <button
        type="button"
        class="img-ctrl-btn is-text"
        :class="{ 'is-active': isAtOneToOne && isZoomed }"
        :disabled="!loaded"
        :title="isZh ? '1:1 原始像素' : 'Actual size (1:1)'"
        @click="setZoom(1 / (fit || 1), 0, 0)"
      >
        <span>1:1</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.image-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  overflow: hidden;
  background-color: var(--bg-in);
  background-image:
    linear-gradient(45deg, color-mix(in srgb, var(--bd) 24%, transparent) 25%, transparent 25%),
    linear-gradient(-45deg, color-mix(in srgb, var(--bd) 24%, transparent) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, color-mix(in srgb, var(--bd) 24%, transparent) 75%),
    linear-gradient(-45deg, transparent 75%, color-mix(in srgb, var(--bd) 24%, transparent) 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}

.image-stage-media {
  position: absolute;
  left: 50%;
  top: 50%;
  max-width: none;
  max-height: none;
  user-select: none;
  transform: translate(-50%, -50%);
  transform-origin: center center;
}

.image-stage-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.image-stage-loading .is-spin {
  animation: spin 1s linear infinite;
}

.image-stage-controls {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 5px;
  border-radius: var(--r-md);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: color-mix(in srgb, var(--bg2) 92%, transparent);
  box-shadow: var(--sh);
}

.img-ctrl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 24px;
  height: 24px;
  padding: 0 5px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  font-size: var(--text-xs);
  font-family: var(--font-tabular);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.img-ctrl-btn:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

.img-ctrl-btn.is-active {
  background: color-mix(in srgb, var(--ac) 16%, transparent);
  color: var(--ac2);
}

.img-ctrl-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.img-ctrl-glyph {
  font-size: 15px;
  line-height: 1;
}

.img-ctrl-pct {
  min-width: 40px;
  text-align: center;
  font-family: var(--font-tabular);
  font-size: var(--text-xxs);
  color: var(--t2);
}

.img-ctrl-sep {
  width: 1px;
  height: 14px;
  margin: 0 2px;
  background: var(--bd);
}
</style>
