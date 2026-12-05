<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter, useRoute } from 'vue-router'
import { useAppStore } from '@/stores/app'
import { switchLanguage } from '@/i18n/vue-i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useEscapeLayer } from '@/composables/useEscapeStack'
import MsIcon from '../ui/MsIcon.vue'
import ServiceIdentityIcon from '../ui/ServiceIdentityIcon.vue'
// 主题切换是全局偏好, 与页面无关, 和同为全局偏好的语言切换放在一起
import ThemeToggle from '../ui/ThemeToggle.vue'
import type { IconName } from '@/config/icon-codepoints'

defineOptions({ name: 'AppSidebar' })

const { t, locale } = useI18n({ useScope: 'global' })
const router = useRouter()
const route = useRoute()
const app = useAppStore()
const mobileQuery = window.matchMedia('(max-width: 768px)')
const isMobile = ref(mobileQuery.matches)
// 桌面的折叠偏好不影响手机菜单；跨过断点时清理遮罩状态。
function onViewportChange(event: MediaQueryListEvent) {
  isMobile.value = event.matches
  app.closeMobileSidebar()
}
onMounted(() => mobileQuery.addEventListener('change', onViewportChange))
onUnmounted(() => mobileQuery.removeEventListener('change', onViewportChange))

useEscapeLayer({
  priority: 'drawer',
  enabled: () => app.mobileSidebarOpen,
  onEscape: () => app.closeMobileSidebar(),
})
const isCollapsed = computed(() => app.sidebarCollapsed && !isMobile.value)

const shortCommit = computed(() => (app.commit || '').substring(0, 7))
const commitUrl = computed(() =>
  shortCommit.value
    ? `https://github.com/vvb7456/ComfyCarry/commit/${app.commit}`
    : 'https://github.com/vvb7456/ComfyCarry'
)

interface NavItem {
  page: string
  icon?: IconName
  /** 服务身份 (config/serviceIdentity.ts), 优先于 icon */
  service?: string
  labelKey?: string
  label?: string
}

interface NavGroup {
  key: string
  titleKey: string
  items: NavItem[]
}

const navGroups: NavGroup[] = [
  {
    key: 'workspace',
    titleKey: 'nav.group_workspace',
    items: [
      { page: 'dashboard', service: 'dashboard', labelKey: 'nav.dashboard' },
      { page: 'generate',  icon: 'auto_awesome', labelKey: 'nav.generate' },
      { page: 'models',    icon: 'view_in_ar',   labelKey: 'nav.models' },
    ],
  },
  {
    key: 'services',
    titleKey: 'nav.group_services',
    items: [
      { page: 'comfyui', service: 'comfyui', label: 'ComfyUI' },
      { page: 'jupyter', service: 'jupyter', label: 'Jupyter' },
      { page: 'agent',   service: 'agent',   labelKey: 'nav.agent' },
    ],
  },
  {
    key: 'network',
    titleKey: 'nav.group_network',
    items: [
      { page: 'sync',   service: 'sync',   labelKey: 'nav.sync' },
      { page: 'tunnel', service: 'tunnel', labelKey: 'nav.tunnel' },
      { page: 'ssh',    service: 'ssh',    label: 'SSH' },
    ],
  },
  {
    key: 'system',
    titleKey: 'nav.group_system',
    items: [
      { page: 'settings', icon: 'settings', labelKey: 'nav.settings' },
    ],
  },
]

const currentPage = computed(() => route.name as string)

// 激活态匹配: 'generate' 入口需兼容子路径 (/generate/image, /generate/video 等);
// 'settings' 按路径前缀匹配 (兜底); 其余按 route.name 精确匹配
function isNavActive(item: NavItem): boolean {
  if (item.page === 'generate') return route.path.startsWith('/generate')
  if (item.page === 'settings') return route.path.startsWith('/settings')
  return currentPage.value === item.page
}

function navTo(item: NavItem) {
  router.push({ name: item.page })
  app.closeMobileSidebar()
}

function getLabel(item: NavItem) {
  return item.labelKey ? t(item.labelKey) : (item.label ?? '')
}

function setLang(lng: string) {
  switchLanguage(lng)
}

function toggleLang() {
  switchLanguage(locale.value === 'zh-CN' ? 'en' : 'zh-CN')
}

let loggingOut = false
async function logout() {
  if (loggingOut) return
  loggingOut = true
  try {
    await fetch('/logout', { method: 'POST' })
  } catch {
    // 即使请求异常也兜底跳转登录页
  } finally {
    window.location.href = '/login'
  }
}
</script>

<template>
  <nav class="sidebar" :class="{ collapsed: isCollapsed, 'mobile-open': app.mobileSidebarOpen }">
    <button
      type="button"
      class="sidebar-toggle"
      :title="t('common.sidebar.toggle')"
      :aria-label="t('common.sidebar.toggle')"
      @click="app.toggleSidebar()"
    >
      <MsIcon name="chevron_left" size="xs" />
    </button>

    <div class="sidebar-logo" role="img" aria-label="ComfyCarry Dashboard">
      <img src="/logo-mark.svg?v=2" alt="" class="logo-icon" width="28" height="28" />
      <div class="logo-text" aria-hidden="true">
        <strong>Comfy<span class="logo-text__b">Carry</span></strong>
        <span>DASHBOARD</span>
      </div>
    </div>

    <div class="sidebar-nav">
      <div
        v-for="(group, idx) in navGroups"
        :key="group.key"
        class="nav-group"
        :class="{ 'first-group': idx === 0 }"
      >
        <div class="nav-group-header">
          <span class="nav-group-title">{{ t(group.titleKey) }}</span>
          <span class="nav-group-divider" aria-hidden="true" />
        </div>
        <div class="nav-group-items">
          <button
            type="button"
            v-for="item in group.items"
            :key="item.page"
            class="nav-item"
            :class="{ active: isNavActive(item) }"
            :title="isCollapsed ? getLabel(item) : undefined"
            :aria-label="isCollapsed ? getLabel(item) : undefined"
            @click="navTo(item)"
          >
            <span class="icon">
              <ServiceIdentityIcon v-if="item.service" :service="item.service" size="md" />
              <MsIcon v-else-if="item.icon" :name="item.icon" size="md" />
            </span>
            <span class="nav-label">{{ getLabel(item) }}</span>
          </button>
        </div>
      </div>
    </div>

    <div class="sidebar-footer">
      <div class="footer-expanded">
        <div class="footer-tools">
          <button
            type="button"
            class="tool-btn"
            :title="locale === 'zh-CN' ? t('common.lang.switch_en') : t('common.lang.switch_zh')"
            :aria-label="locale === 'zh-CN' ? t('common.lang.switch_en') : t('common.lang.switch_zh')"
            @click="toggleLang()"
          >{{ locale === 'zh-CN' ? 'EN' : '中' }}</button>
          <ThemeToggle class="tool-btn" />
          <button
            type="button"
            class="tool-btn"
            :title="t('common.btn.logout')"
            :aria-label="t('common.btn.logout')"
            @click="logout()"
          >
            <MsIcon name="logout" />
          </button>
          <a
            class="ver"
            :href="commitUrl"
            target="_blank"
            rel="noopener"
            :title="shortCommit ? `${app.branch}@${shortCommit} ${app.version || ''}`.trim() : ''"
          >{{ app.version || shortCommit }}</a>
        </div>
      </div>
      <div class="footer-collapsed">
        <div class="lang-switcher-collapsed">
          <button
            type="button"
            class="lang-btn-mini"
            :class="{ active: locale === 'zh-CN' }"
            :title="t('common.lang.switch_zh')"
            :aria-label="t('common.lang.switch_zh')"
            @click="setLang('zh-CN')"
          >中</button>
          <button
            type="button"
            class="lang-btn-mini"
            :class="{ active: locale === 'en' }"
            :title="t('common.lang.switch_en')"
            :aria-label="t('common.lang.switch_en')"
            @click="setLang('en')"
          >EN</button>
        </div>
        <div class="footer-theme-collapsed"><ThemeToggle /></div>
        <button
          type="button"
          class="logout-btn-collapsed"
          :title="t('common.btn.logout')"
          :aria-label="t('common.btn.logout')"
          @click="logout()"
        >
          <MsIcon name="logout" />
        </button>
      </div>
    </div>
  </nav>
</template>

<style scoped>
.footer-theme-collapsed {
  display: flex;
  justify-content: center;
  margin-bottom: 6px;
}

.logout-btn-collapsed {
  background: none;
  border: none;
  padding: 0;
  color: var(--t3);
  font-size: .9rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.logout-btn-collapsed:hover {
  color: var(--t1);
}
</style>
