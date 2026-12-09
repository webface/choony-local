// Logo SVG clean-up helper.
// Logo SVG clean-up, without a DOM. Logo makers (vectorizers such as Recraft's) bake an opaque, near-white canvas into the file:
// a full-viewBox <path> or <rect>, often after a <metadata> block and in a
// colour like rgb(254,255,254). Left in, it prints as a white slab, and a
// one-colour (white) copy of the logo turns it into a solid white box.

/** Any CSS colour we meet in logo files (#rgb, #rrggbb, rgb(), white/black) as #rrggbb, else null. */
export function colourHex(c: string | null | undefined): string | null {
  if (!c) return null
  const v = c.trim().toLowerCase()
  if (v === 'white') return '#ffffff'
  if (v === 'black') return '#000000'
  let m = /^#([0-9a-f]{3})$/.exec(v)
  if (m) return '#' + m[1].split('').map((x) => x + x).join('')
  m = /^#([0-9a-f]{6})$/.exec(v)
  if (m) return '#' + m[1]
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(v)
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return null
    return '#' + [m[1], m[2], m[3]].map((n) => Math.max(0, Math.min(255, Math.round(parseFloat(n)))).toString(16).padStart(2, '0')).join('')
  }
  return null
}

/** Light enough to read as paper: every channel high. */
export function isPale(hex: string | null): boolean {
  if (!hex) return false
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return Math.min(r, g, b) >= 238
}

/** The fill a shape tag declares (attribute or inline style), as hex. */
export function tagFill(tag: string): string | null {
  const style = /\sstyle\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]
  const fromStyle = style ? /(?:^|;)\s*fill\s*:\s*([^;]+)/i.exec(style)?.[1] : undefined
  return colourHex(fromStyle ?? /\sfill\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1])
}

function viewBox(svg: string): { x: number; y: number; w: number; h: number } | null {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? ''
  const vb = (/\sviewBox\s*=\s*["']([^"']+)["']/i.exec(root)?.[1] || '').split(/[\s,]+/).map(Number)
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { x: vb[0], y: vb[1], w: vb[2], h: vb[3] }
  const w = parseFloat(/\swidth\s*=\s*["']([\d.]+)/i.exec(root)?.[1] || '0')
  const h = parseFloat(/\sheight\s*=\s*["']([\d.]+)/i.exec(root)?.[1] || '0')
  return w > 0 && h > 0 ? { x: 0, y: 0, w, h } : null
}

/** Rough bounding box of a <rect> or an absolute-coordinate <path> (Recraft writes M/L/C absolute). */
function shapeBox(tag: string, vb: { w: number; h: number }): { x0: number; y0: number; x1: number; y1: number } | null {
  if (/\stransform\s*=\s*["'](?!\s*translate\(\s*0\s*,\s*0\s*\)\s*["'])/i.test(tag)) return null
  if (/^<rect\b/i.test(tag)) {
    const num = (a: string, full: number, dflt: number) => {
      const v = new RegExp(`\\s${a}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1]
      if (!v) return dflt
      return v.trim().endsWith('%') ? (parseFloat(v) / 100) * full : parseFloat(v)
    }
    const x = num('x', vb.w, 0)
    const y = num('y', vb.h, 0)
    return { x0: x, y0: y, x1: x + num('width', vb.w, NaN), y1: y + num('height', vb.h, NaN) }
  }
  const d = /\sd\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
  if (!d || /[a-df-y]/.test(d)) return null // relative commands (z closes either way): not worth guessing
  const n = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []).map(Number)
  if (n.length < 4) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i + 1 < n.length; i += 2) {
    x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i])
    y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1])
  }
  return { x0, y0, x1, y1 }
}

const SHAPE = /<(rect|path)\b[^>]*?(?:\/>|>\s*<\/\1\s*>)/gi

/**
 * Removes the paper a logo maker painted behind the logo: any <rect>/<path>
 * covering (nearly) the whole viewBox in a near-white fill, wherever it sits.
 * Also drops <metadata> (provenance blobs, often 30 KB+). A white shape that
 * is part of the logo is smaller than the canvas, so it stays.
 */
export function dropSvgBackdrop(svg: string): string {
  const vb = viewBox(svg)
  let s = svg.replace(/<metadata\b[\s\S]*?<\/metadata\s*>/gi, '')
  if (!vb) return s
  s = s.replace(SHAPE, (tag) => {
    if (!isPale(tagFill(tag))) return tag
    const b = shapeBox(tag, vb)
    if (!b) return tag
    const covers = b.x0 <= vb.x + vb.w * 0.03 && b.y0 <= vb.y + vb.h * 0.03 && b.x1 >= vb.x + vb.w * 0.97 && b.y1 >= vb.y + vb.h * 0.97
    return covers ? '' : tag
  })
  return s
}

/** True when the SVG still paints a near-white canvas behind the logo. */
export function hasSvgBackdrop(svg: string): boolean {
  return dropSvgBackdrop(svg).replace(/<metadata\b[\s\S]*?<\/metadata\s*>/gi, '') !== svg.replace(/<metadata\b[\s\S]*?<\/metadata\s*>/gi, '')
}

/**
 * Near-white shapes removed outright: in a one-colour copy of a logo they are
 * paper or knockouts, and painting them in the ink would bury the mark. Use
 * paintPaleShapes instead when the colour behind the logo is known.
 */
export function dropPaleShapes(svg: string): string {
  return svg.replace(SHAPE, (tag) => (isPale(tagFill(tag)) ? '' : tag))
}

/** How many distinct non-pale fill colours the shapes use. */
export function svgColourCount(svg: string): number {
  const set = new Set<string>()
  for (const m of dropSvgBackdrop(svg).matchAll(/<(?:rect|path|circle|ellipse|polygon|polyline)\b[^>]*>/gi)) {
    const c = tagFill(m[0])
    if (c && !isPale(c)) set.add(c)
  }
  for (const m of svg.matchAll(/\.[\w-]+\s*\{[^}]*fill\s*:\s*([^;}]+)/gi)) {
    const c = colourHex(m[1])
    if (c && !isPale(c)) set.add(c)
  }
  return set.size
}

/** An illustration rather than a mark: four or more colours. Flattened to one colour it becomes a silhouette. */
export const isIllustratedSvg = (svg: string) => svgColourCount(svg) >= 4

/**
 * The logo's main colour: the fill covering the most area (by bounding box),
 * ignoring near-white paper and transparent fills. Hex, or null for none.
 */
export function svgMainColour(svg: string): string | null {
  const vb = viewBox(dropSvgBackdrop(svg)) ?? { x: 0, y: 0, w: 1, h: 1 }
  const area = new Map<string, number>()
  for (const m of dropSvgBackdrop(svg).matchAll(SHAPE)) {
    const c = tagFill(m[0])
    if (!c || isPale(c)) continue
    const b = shapeBox(m[0], vb)
    const a = b ? Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0)) : 1
    area.set(c, (area.get(c) ?? 0) + a)
  }
  // shapes styled by class or other elements: fall back to every declared fill
  if (!area.size)
    for (const m of svg.matchAll(/fill\s*[:=]\s*["']?\s*(#[0-9a-f]{3,6}\b|rgba?\([^)]*\))/gi)) {
      const c = colourHex(m[1])
      if (c && !isPale(c)) area.set(c, (area.get(c) ?? 0) + 1)
    }
  return [...area.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

/**
 * The viewBox cropped to what is drawn (plus a hair of margin), so a logo that
 * sits in the middle of a big square canvas fills the box it is placed in.
 * Only when every shape's box can be read (absolute rect/path coordinates);
 * anything else is left as it is.
 */
export function trimSvgToContent(svg: string): string {
  const vb = viewBox(svg)
  if (!vb) return svg
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  let n = 0
  for (const m of svg.matchAll(/<(circle|ellipse|polygon|polyline|line|text|image|use)\b/gi)) if (m) return svg
  for (const m of svg.matchAll(SHAPE)) {
    if (/\sfill\s*=\s*["']none["']/i.test(m[0]) && !/\sstroke\s*=/i.test(m[0])) continue
    const b = shapeBox(m[0], vb)
    if (!b || !isFinite(b.x0) || !isFinite(b.x1)) return svg
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1)
    n++
  }
  if (!n) return svg
  x0 = Math.max(vb.x, x0); y0 = Math.max(vb.y, y0); x1 = Math.min(vb.x + vb.w, x1); y1 = Math.min(vb.y + vb.h, y1)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0 || (w > vb.w * 0.9 && h > vb.h * 0.9)) return svg
  const pad = Math.max(w, h) * 0.02
  const nb = { x: x0 - pad, y: y0 - pad, w: w + 2 * pad, h: h + 2 * pad }
  const r = (v: number) => Math.round(v * 100) / 100
  return svg.replace(/<svg\b[^>]*>/i, (root) => {
    const scale = (attr: string, full: number, part: number) => {
      const v = new RegExp(`\\s${attr}\\s*=\\s*["']([\\d.]+)([a-z%]*)["']`, 'i').exec(root)
      return v && v[2] !== '%' ? root.replace(v[0], ` ${attr}="${r((parseFloat(v[1]) * part) / full)}${v[2]}"`) : root
    }
    root = scale('width', vb.w, nb.w)
    root = scale('height', vb.h, nb.h)
    const vbAttr = `viewBox="${r(nb.x)} ${r(nb.y)} ${r(nb.w)} ${r(nb.h)}"`
    return /\sviewBox\s*=/i.test(root) ? root.replace(/viewBox\s*=\s*["'][^"']*["']/i, vbAttr) : root.replace(/<svg\b/i, `<svg ${vbAttr}`)
  })
}

/** A logo file ready for a card: the logo maker's paper removed, the canvas cropped to the logo. */
export const cleanLogoSvg = (svg: string) => trimSvgToContent(dropSvgBackdrop(svg))

/**
 * Near-white shapes painted `colour` and marked data-knockout, so a one-colour
 * pass leaves them alone. Logo makers draw the holes in letters (o, a, e, D)
 * as white shapes on top of the letter: painted in the colour behind the logo,
 * they stay holes.
 */
export function paintPaleShapes(svg: string, colour: string): string {
  return svg.replace(SHAPE, (tag) => {
    if (!isPale(tagFill(tag))) return tag
    const open = tag.replace(/\sfill\s*=\s*["'][^"']*["']/gi, '').replace(/\sstyle\s*=\s*["']([^"']*)["']/i, (m, st: string) => {
      const rest = st.replace(/(?:^|;)\s*fill\s*:[^;]*/gi, '').replace(/^;+/, '')
      return rest.trim() ? ` style="${rest}"` : ''
    })
    return open.replace(/^<(rect|path)\b/i, `<$1 data-knockout="1" fill="${colour}"`)
  })
}
