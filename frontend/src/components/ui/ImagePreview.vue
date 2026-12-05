<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from './MsIcon.vue'
import { lockBodyScroll, unlockBodyScroll } from './BaseModal.vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'

defineOptions({ name: 'ImagePreview' })

const { t } = useI18n({ useScope: 'global' })

const props = withDefaults(defineProps<{
  modelValue: boolean
  images: string[]
  initialIndex?: number
}>(), {
  initialIndex: 0,
})

const emit = defineEmits<{ 'update:modelValue': [boolean] }>()

const overlayRef = ref<HTMLElement | null>(null)
const hasBodyLock = ref(false)
const idx = ref(0)
const loaded = ref(false)

const src = computed(() => props.images[idx.value] || '')
const total = computed(() => props.images.length)
const hasNav = computed(() => total.value > 1)
// URL 形如 /api/comfyui/view?filename=x.mp4&subfolder=... — 扩展名后可能是 ? & 或结尾
const isVideo = computed(() => /\.(mp4|webm|mov|avi|mkv)([?&]|$)/i.test(src.value))

watch(() => props.modelValue, (open) => {
  if (open) {
    idx.value = Math.max(0, Math.min(props.initialIndex, total.value - 1))
    loaded.value = false
    if (!hasBodyLock.value) {
      lockBodyScroll()
      hasBodyLock.value = true
    }
    window.addEventListener('keydown', onKey)
  } else {
    window.removeEventListener('keydown', onKey)
    if (hasBodyLock.value) {
      unlockBodyScroll()
      hasBodyLock.value = false
    }
  }
}, { immediate: true })

function close() { emit('update:modelValue', false) }

useEscapeLayer({
  priority: 'lightbox',
  enabled: () => props.modelValue,
  elements: () => [overlayRef.value],
  onEscape: close,
})

// Track mousedown origin to prevent drag-close (selecting text/dragging inside the frame)
const mouseDownOnOverlay = ref(false)
function onOverlayMousedown(e: MouseEvent) {
  mouseDownOnOverlay.value = e.target === e.currentTarget
}
function onOverlayClick(e: MouseEvent) {
  if (e.target === e.currentTarget && mouseDownOnOverlay.value) close()
  mouseDownOnOverlay.value = false
}

function prev() {
  if (idx.value > 0) { idx.value--; loaded.value = false }
}

function next() {
  if (idx.value < total.value - 1) { idx.value++; loaded.value = false }
}

function onKey(e: KeyboardEvent) {
  if (!props.modelValue) return
  if (e.key === 'ArrowLeft') prev()
  else if (e.key === 'ArrowRight') next()
}

onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  if (hasBodyLock.value) {
    unlockBodyScroll()
    hasBodyLock.value = false
  }
})
</script>

<template>
  <Teleport to="body">
    <Transition name="ip-fade">
      <div v-if="modelValue" ref="overlayRef" class="ip-overlay" @mousedown="onOverlayMousedown" @click="onOverlayClick">
        <button type="button" class="ip-close" :aria-label="t('common.btn.close')" :title="t('common.btn.close')" @click="close">
          <MsIcon name="close" />
        </button>

        <button
          type="button"
          v-if="hasNav"
          class="ip-arrow ip-arrow--left"
          :aria-label="t('common.btn.prev_image')"
          :title="t('common.btn.prev_image')"
          :disabled="idx === 0"
          @click="prev"
        >
          <MsIcon name="chevron_left" />
        </button>

        <div class="ip-frame">
          <video
            v-if="isVideo"
            :key="`video:${src}`"
            :src="src"
            controls autoplay loop muted playsinline disablepictureinpicture
            controlslist="nodownload noplaybackrate nofullscreen"
            class="ip-media"
            :class="{ 'ip-media--loaded': loaded }"
            @loadeddata="loaded = true"
          />
          <img
            v-else
            :key="`image:${src}`"
            :src="src"
            alt=""
            class="ip-media"
            :class="{ 'ip-media--loaded': loaded }"
            @load="loaded = true"
          />
          <div v-if="!loaded" class="ip-loader">
            <MsIcon name="hourglass_empty" size="lg" />
          </div>
        </div>

        <button
          type="button"
          v-if="hasNav"
          class="ip-arrow ip-arrow--right"
          :aria-label="t('common.btn.next_image')"
          :title="t('common.btn.next_image')"
          :disabled="idx >= total - 1"
          @click="next"
        >
          <MsIcon name="chevron_right" />
        </button>

        <div v-if="hasNav" class="ip-counter">{{ idx + 1 }} / {{ total }}</div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ip-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-lightbox);
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, .82);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

.ip-fade-enter-active,
.ip-fade-leave-active { transition: opacity .2s ease; }
.ip-fade-enter-from,
.ip-fade-leave-to { opacity: 0; }

.ip-close {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, .12);
  border: none;
  border-radius: 50%;
  color: #fff;
  cursor: pointer;
  transition: background .15s;
  z-index: 2;
}
.ip-close:hover { background: rgba(255, 255, 255, .25); }

.ip-frame {
  position: relative;
  max-width: 90vw;
  max-height: 85vh;
  border-radius: var(--rs, 8px);
  overflow: hidden;
  box-shadow: 0 8px 32px rgba(0, 0, 0, .5);
  border: 2px solid rgba(255, 255, 255, .1);
  background: var(--bg2, #1a1a2e);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ip-media {
  display: block;
  max-width: 90vw;
  max-height: 85vh;
  width: auto;
  height: auto;
  object-fit: contain;
  opacity: 0;
  transition: opacity .2s;
}
.ip-media--loaded { opacity: 1; }

.ip-loader {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--t3, #888);
  min-width: 200px;
  min-height: 200px;
}

.ip-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, .1);
  border: none;
  border-radius: 50%;
  color: #fff;
  font-size: 1.5rem;
  cursor: pointer;
  transition: background .15s, opacity .15s;
  z-index: 2;
}
.ip-arrow:hover:not(:disabled) { background: rgba(255, 255, 255, .25); }
.ip-arrow:disabled { opacity: .25; cursor: default; }
.ip-arrow--left { left: 20px; }
.ip-arrow--right { right: 20px; }

.ip-counter {
  position: absolute;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 14px;
  background: rgba(0, 0, 0, .5);
  border-radius: 12px;
  color: rgba(255, 255, 255, .8);
  font-size: .82rem;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
</style>
