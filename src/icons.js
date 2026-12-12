// Icon packs:
//   brand:<slug>  -> Simple Icons (CC0)   https://simpleicons.org  (slug = file name, e.g. discord, googlechrome)
//   ui:<name>     -> Lucide (ISC)         https://lucide.dev       (e.g. play, mic-off, volume-2)
import { loadImage } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// simple-icons does not export its package.json, so resolve from the project's node_modules
const MODULES = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules')
const SIMPLE = join(MODULES, 'simple-icons', 'icons')
const LUCIDE = join(MODULES, 'lucide-static', 'icons')

const svgCache = new Map()
const imgCache = new Map()

function svgFor(ref, color, size) {
  const [pack, name] = ref.split(':')
  const key = `${pack}:${name}`
  let svg = svgCache.get(key)
  if (!svg) {
    svg = readFileSync(join(pack === 'brand' ? SIMPLE : LUCIDE, `${name}.svg`), 'utf8')
    svgCache.set(key, svg)
  }
  if (pack === 'brand') {
    // Simple Icons: single path, no fill set
    return svg.replace('<svg ', `<svg width="${size}" height="${size}" fill="${color}" `)
  }
  // Lucide: stroke icons drawn with currentColor
  return svg
    .replace(/width="\d+"/, `width="${size}"`)
    .replace(/height="\d+"/, `height="${size}"`)
    .replace(/currentColor/g, color)
    .replace(/stroke-width="[\d.]+"/, 'stroke-width="2.2"')
}

/** @returns {Promise<import('@napi-rs/canvas').Image>} */
export async function iconImage(ref, color = '#ffffff', size = 96) {
  const key = `${ref}|${color}|${size}`
  if (!imgCache.has(key)) imgCache.set(key, await loadImage(Buffer.from(svgFor(ref, color, size))))
  return imgCache.get(key)
}

/** Official brand color from Simple Icons, e.g. brandHex('discord') -> '#5865F2' */
export function brandHex(slug) {
  const data = JSON.parse(readFileSync(join(SIMPLE, '..', 'data', 'simple-icons.json'), 'utf8'))
  const list = Array.isArray(data) ? data : data.icons
  const slugify = (t) => t.toLowerCase().replace(/\+/g, 'plus').replace(/\./g, 'dot').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '')
  const hit = list.find((i) => (i.slug ?? slugify(i.title)) === slug)
  return hit ? `#${hit.hex}` : null
}
