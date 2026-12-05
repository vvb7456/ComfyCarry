<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { RouterView } from 'vue-router'
import AppSidebar from '@/components/layout/AppSidebar.vue'
import BackgroundRunBar from '@/components/layout/BackgroundRunBar.vue'
import ToastContainer from '@/components/ui/ToastContainer.vue'
import ConfirmProvider from '@/components/ui/ConfirmProvider.vue'
import TunnelSwitchOverlay from '@/components/ui/TunnelSwitchOverlay.vue'
import AgentWidget from '@/components/agent/AgentWidget.vue'
import { provideToast, setToastSuppressor } from '@/composables/useToast'
import { useExecNotifications } from '@/composables/useExecNotifications'
import { useTheme } from '@/composables/useTheme'
import { useAgentStore } from '@/stores/agent'
import { useAppStore } from '@/stores/app'
import { useBackgroundRunStore } from '@/stores/backgroundRun'

defineOptions({ name: 'App' })

provideToast()
useTheme()
// 执行终态通知器: App 级常驻, 全站唯一的完成/中断/出错提示出口 (与页面无关)
useExecNotifications()

const app = useAppStore()
const agentStore = useAgentStore()
const backgroundRun = useBackgroundRunStore()

onMounted(() => {
  setToastSuppressor(() => agentStore.isTakeoverActive)
  app.loadVersion()
  backgroundRun.refresh()
})

onUnmounted(() => {
  setToastSuppressor(null)
  backgroundRun.dispose()
})

function onOverlayClick() {
  app.closeMobileSidebar()
}
</script>

<template>
  <ConfirmProvider>
  <div
    class="mobile-overlay"
    :class="{ active: app.mobileSidebarOpen }"
    @click="onOverlayClick"
  />

  <AppSidebar />

  <main class="content" :class="{ 'sidebar-collapsed': app.sidebarCollapsed }">
    <RouterView v-slot="{ Component, route }">
      <Transition name="page-fade" mode="out-in">
        <KeepAlive include="GeneratePage,ModelsPage">
          <component :is="Component" :key="route.name || route.path" />
        </KeepAlive>
      </Transition>
    </RouterView>
  </main>

  <ToastContainer />
  <BackgroundRunBar />
  <TunnelSwitchOverlay />
  <AgentWidget />
  </ConfirmProvider>
</template>
