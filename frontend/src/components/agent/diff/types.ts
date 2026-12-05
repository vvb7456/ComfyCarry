export type FileDiffStatus = 'added' | 'modified' | 'deleted'

export interface DiffItem {
  path: string
  status: FileDiffStatus
  patch?: string
  before?: string
  after?: string
  additions: number
  deletions: number
  first_changed_line?: number
}

export type DiffStyle = 'unified' | 'split'

export type DiffExpandMode = 'collapse' | 'expand'

export interface LineRange {
  start: number
  end: number
}
