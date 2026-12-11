import { useCurrentFrame } from 'remotion'
import type { StrokeCharacter } from '../shared/contracts'

interface StrokeRowProps {
  characters: StrokeCharacter[]
  color?: string
  strokeWidth?: number
}

interface AnimatedStrokeProps extends StrokeRowProps {
  endFrame: number
  animate: boolean
}

type StrokeCellsProps = StrokeRowProps & { progress: number; guides: boolean }

function StrokeCells({ characters, color = 'currentColor', strokeWidth = 4, progress, guides }: StrokeCellsProps) {
  const strokeStarts: number[] = []
  let numberOfStrokes = 0
  for (const { paths } of characters) {
    strokeStarts.push(numberOfStrokes)
    numberOfStrokes += paths.length
  }

  return (
    <div aria-label={characters.map(({ character }) => character).join('')} style={{
      display: 'grid', gridTemplateColumns: `repeat(${Math.max(characters.length, 1)}, minmax(0, 1fr))`,
      gap: guides ? '1%' : 0, width: '100%', alignItems: 'center', color,
    }}>
      {characters.map(({ character, paths }, index) => {
        const strokeStart = strokeStarts[index]
        return (
          <svg key={`${character}-${index}`} aria-hidden="true" viewBox="0 0 109 109" style={{ display: 'block', width: '100%', overflow: 'visible' }}>
            {guides && paths.length > 0 && (
              <g fill="none" stroke={color} opacity={0.15} strokeWidth={0.85}>
                <rect x={1} y={1} width={107} height={107} rx={4} />
                <path d="M54.5 3v103M3 54.5h103" strokeDasharray="3 4" />
              </g>
            )}
            {paths.length ? paths.map((path, pathIndex) => {
              const draw = Math.min(1, Math.max(0, progress * numberOfStrokes - strokeStart - pathIndex))
              return (
                <path key={pathIndex} d={path} fill="none" stroke={color} strokeWidth={strokeWidth}
                  strokeLinecap="round" strokeLinejoin="round" pathLength={1}
                  strokeDasharray={1} strokeDashoffset={1 - draw} opacity={draw > 0 ? 1 : 0} />
              )
            }) : (
              <text x={54.5} y={57} textAnchor="middle" dominantBaseline="central" fill={color} fontSize={92} fontWeight={700}>{character}</text>
            )}
          </svg>
        )
      })}
    </div>
  )
}

export function StrokeAnimation({ endFrame, animate, ...props }: AnimatedStrokeProps) {
  const frame = useCurrentFrame()
  return <StrokeCells {...props} progress={animate ? Math.min(1, frame / Math.max(1, endFrame)) : 1} guides={animate} />
}

export function StrokePreview(props: StrokeRowProps) {
  return <StrokeCells {...props} progress={1} guides />
}
