export interface SettingsResponse {
  civitai_key_set?: boolean
  civitai_key?: string
  api_key?: string
  managed?: boolean
  gpu_name?: string
}

export interface PasswordChangeResponse {
  message?: string
  error?: string
}

export interface ApiKeyResponse {
  ok?: boolean
  api_key?: string
  error?: string
}

export interface CivitaiKeyResponse {
  ok?: boolean
  error?: string
}

export interface ReinitializeResponse {
  ok?: boolean
  errors?: string[]
}
