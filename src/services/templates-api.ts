import type { Template } from '../../shared/contracts'
import { api } from './api'

export function fetchTemplates() {
  return api<Template[]>('/templates')
}

export function saveTemplate(template: Template) {
  return api<Template[]>('/templates', 'POST', template)
}

export function deleteTemplate(id: string) {
  return api<Template[]>('/templates/' + encodeURIComponent(id), 'DELETE')
}

export function uploadAsset(name: string, content: string) {
  return api<{ url: string }>('/assets', 'POST', { name, content })
}
