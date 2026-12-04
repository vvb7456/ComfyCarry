import type { InjectionKey, Ref } from 'vue'

export const AGENT_MODAL_HOST_KEY: InjectionKey<Ref<HTMLElement | null>> = Symbol('agent-modal-host')
