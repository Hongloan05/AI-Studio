import {Router} from 'express'
import {z} from 'zod'
import {kanjiEntrySchema} from '../../shared/contracts.ts'
import {deleteKanji, importKanji, listKanji, saveKanji} from '../kanji/library.ts'
import {loadStrokes} from '../kanji/strokes.ts'

const saveKanjiBodySchema = kanjiEntrySchema
  .omit({id: true, characters: true})
  .extend({id: kanjiEntrySchema.shape.id.optional()})

const importBodySchema = z.object({
  format: z.enum(['json', 'csv', 'txt']),
  content: z.string().trim().min(1).max(2_000_000),
})

export function createKanjiRouter() {
  const router = Router()

  router.get('/kanji', async (_request, response) => response.json(await listKanji()))

  router.post('/kanji', async (request, response) => {
    response.json(await saveKanji(saveKanjiBodySchema.parse(request.body)))
  })

  router.delete('/kanji/:id', async (request, response) => {
    await deleteKanji(kanjiEntrySchema.shape.id.parse(request.params.id))
    response.json({ok: true})
  })

  router.get('/kanji/strokes', async (request, response) => {
    const word = kanjiEntrySchema.shape.kanji.parse(request.query.word)
    response.json(await loadStrokes(word))
  })

  router.post('/kanji/import', async (request, response) => {
    const {format, content} = importBodySchema.parse(request.body)
    response.json(await importKanji(format, content))
  })

  return router
}
