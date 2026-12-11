import { useEffect, useState } from 'react'
import { staticFile, useDelayRender } from 'remotion'

const family = 'Kanji Studio Noto Sans JP'
let fontReady: Promise<void> | undefined

function loadJapaneseFont() {
  fontReady ??= new FontFace(family, `url(${JSON.stringify(staticFile('fonts/NotoSansJP.ttf'))})`, { weight: '100 900' })
    .load().then(font => { document.fonts.add(font) })
  return fontReady
}

export function useJapaneseFont() {
  const { continueRender, delayRender } = useDelayRender()
  const [handle] = useState(() => delayRender('Load local Japanese font'))
  useEffect(() => {
    void loadJapaneseFont().catch(() => undefined).finally(() => continueRender(handle))
    return () => continueRender(handle)
  }, [continueRender, handle])
}
