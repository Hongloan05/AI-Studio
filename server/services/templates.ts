import {resolve} from 'node:path'
import type {Template} from '../../shared/contracts.ts'
import {dataDirectory, readJson, writeJson} from '../core.ts'

const templateFile = resolve(dataDirectory, 'templates.json')
let templateWrite = Promise.resolve()

function updateTemplates(change: (templates: Template[]) => Template[]) {
  const work = templateWrite.then(async () => {
    const next = change(await readJson<Template[]>(templateFile, []))
    await writeJson(templateFile, next)
    return next
  })
  templateWrite = work.then(() => undefined, () => undefined)
  return work
}

export function listTemplates(): Promise<Template[]> {
  return readJson<Template[]>(templateFile, [])
}

export function saveTemplate(template: Template): Promise<Template[]> {
  return updateTemplates((templates) => [...templates.filter((item) => item.id !== template.id), template])
}

export function deleteTemplate(id: string): Promise<Template[]> {
  return updateTemplates((templates) => templates.filter((item) => item.id !== id))
}
