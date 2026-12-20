import type { Policy } from './config.js'
import type { Layout } from './layout.js'

const phone = 416
export const normalBytes = 64 * 1024
export const minimumBytes = (p: { minBytes: number | 'auto' }) =>
  p.minBytes === 'auto' ? 8 * 1024 : p.minBytes

export type Decision = {
  mode: 'auto'
  reason:
    | 'below-floor'
    | 'resize'
    | 'configured-widths'
    | 'same-width'
    | 'insufficient-margin'
    | 'low-estimate'
    | 'unknown-layout'
  displayWidth?: number
  targetWidth?: number
  estimatedSavingsBytes?: number
  requiredSavingsBytes?: number
}

// Only evaluate sizes expressions we can bound. Keep the original sizes string
// for the browser, including all media queries and fractional values.
function projectedWidth(sizes: string | undefined) {
  const px = (s: string) => {
    const m = /^(\d+(?:\.\d+)?)(px|vw)$/.exec(s)
    return m && Number(m[1]) * (m[2] === 'vw' ? phone / 100 : 1)
  }
  let rest = sizes?.trim()
  while (rest) {
    const part =
      /^(?:\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)\s+)?(min\([^()]+\)|[\d.]+(?:px|vw))\s*(?:,\s*|$)/.exec(
        rest,
      )
    if (!part) return
    rest = rest.slice(part[0].length)
    const [, condition, breakpoint, value] = part
    if (condition && (condition === 'min' ? phone < +breakpoint : phone > +breakpoint)) continue
    const min = /^min\(([^,]+),\s*([^,]+)\)$/.exec(value)
    const a = px(min?.[1] ?? value),
      b = min && px(min[2])
    if (a && (!min || b)) return Math.ceil(b ? Math.min(a, b) : a)
    return
  }
}

export function smallPlan(
  p: Policy,
  layout: Layout | undefined,
  sizes: string | undefined,
  bytes: number,
  width: number,
  height: number,
  canResize: boolean,
  canReplace: boolean,
) {
  const displayWidth = layout?.geometry?.mobileWidth ?? layout?.slots?.[0] ?? projectedWidth(sizes)
  // One candidate for small sources. Use 3x only when there is still
  // ample headroom, otherwise preserve the more profitable 2x step.
  const dense = p.highDpr && !p.sizes && !p.widths && displayWidth && width >= displayWidth * 5
  const targetWidth = displayWidth && Math.ceil(displayWidth * (dense ? 3 : 2))
  const minimum = Math.max(p.minSavingsBytes, Math.ceil((bytes * p.minSavingsPercent) / 100))
  const decision: Decision = {
    mode: 'auto',
    reason: displayWidth ? 'insufficient-margin' : 'unknown-layout',
    displayWidth,
    targetWidth,
    requiredSavingsBytes: minimum,
  }
  // Manual ladders are opt-in. Apply the byte budget to every candidate.
  if (canResize && p.widths && p.widths.some((w) => w < width)) {
    decision.reason = 'configured-widths'
    decision.targetWidth = undefined
    return decision
  }
  if (canResize && !p.widths && targetWidth && targetWidth <= width * 0.9) {
    const h = (height * targetWidth) / width
    if (Math.abs(Math.round(h) - h) <= h * 0.01) {
      const estimate = Math.floor(bytes * (1 - (targetWidth / width) ** 2))
      // Allow some slack for a change of codec. Validate actual savings
      // against the full requirement before emitting any file.
      if (minimum < bytes && estimate >= minimum * 0.75 && estimate >= bytes * 0.2) {
        decision.reason = 'resize'
        decision.requiredSavingsBytes = Math.max(minimum, Math.ceil(bytes * 0.2))
        decision.estimatedSavingsBytes = estimate
        return decision
      }
      decision.reason = 'low-estimate'
      decision.estimatedSavingsBytes = estimate
    }
  }
  // Dense images can still benefit from a same-size encode. Avoid decoding
  // large, already compact originals on a speculative codec trial.
  if (canReplace && bytes >= width * height * 0.1) {
    const estimate = Math.floor(bytes * 0.3)
    if (estimate >= minimum) {
      decision.reason = 'same-width'
      decision.estimatedSavingsBytes = estimate
      decision.targetWidth = width
    } else decision.estimatedSavingsBytes ??= estimate
  }
  return decision
}
