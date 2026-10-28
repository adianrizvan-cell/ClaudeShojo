import type { AnimatorOutput } from '@shared/animator'
import { Spring } from '@shared/animator'
import type { AvatarRenderer, RendererInfo } from './types'

/**
 * TEMPORARY DEVELOPMENT AVATAR — not a Live2D model.
 *
 * A layered SVG puppet of the character design (docs/CHARACTER_DESIGN.md) driven by
 * the same logical parameters as a real Cubism rig. It exists so the app, state
 * machine and integrations are usable and testable before the commissioned Live2D
 * model is finished. Movement here is simple transforms (parallax, rotation,
 * eyelid clipping) — it has none of the mesh deformation of a real rig.
 */

const VB_W = 400
const VB_H = 600

const SVG = /* svg */ `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VB_W} ${VB_H}" preserveAspectRatio="xMidYMax meet" class="placeholder-svg">
  <defs>
    <linearGradient id="hairGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffb07c"/>
      <stop offset="0.35" stop-color="#f2804f"/>
      <stop offset="0.72" stop-color="#e0683f"/>
      <stop offset="1" stop-color="#8a55d0"/>
    </linearGradient>
    <linearGradient id="hairFrontGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffbe8f"/>
      <stop offset="0.6" stop-color="#f28552"/>
      <stop offset="1" stop-color="#e46e43"/>
    </linearGradient>
    <linearGradient id="tailGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f6915c"/>
      <stop offset="0.55" stop-color="#e46f44"/>
      <stop offset="1" stop-color="#7d4bc4"/>
    </linearGradient>
    <linearGradient id="hornGrad" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#fbf4ea"/>
      <stop offset="0.6" stop-color="#e9ddf3"/>
      <stop offset="1" stop-color="#9b6ad8"/>
    </linearGradient>
    <radialGradient id="irisGrad" cx="0.5" cy="0.62" r="0.6">
      <stop offset="0" stop-color="#ffd27a"/>
      <stop offset="0.45" stop-color="#f59a3c"/>
      <stop offset="0.8" stop-color="#d9562e"/>
      <stop offset="1" stop-color="#5a2a7e"/>
    </radialGradient>
    <linearGradient id="skinShade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f6c7b4" stop-opacity="0.9"/>
      <stop offset="1" stop-color="#f6c7b4" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="wingGrad" x1="1" y1="0" x2="0" y2="0">
      <stop offset="0" stop-color="#fff1ea"/>
      <stop offset="1" stop-color="#f3d6e8"/>
    </linearGradient>
    <clipPath id="eyeClipL"><path id="eyeShapeL" d="M-25 4 C-25 -21 22 -25 26 -1 C25 22 -22 25 -25 4 Z"/></clipPath>
    <clipPath id="eyeClipR"><path id="eyeShapeR" d="M25 4 C25 -21 -22 -25 -26 -1 C-25 22 22 25 25 4 Z"/></clipPath>
    <symbol id="sunburst" viewBox="-10 -10 20 20">
      <g fill="#e8734a">
        ${Array.from({ length: 8 }, (_, i) => `<path transform="rotate(${i * 45})" d="M0 -9.5 L1.6 -2 L0 0 L-1.6 -2 Z"/>`).join('')}
        <circle r="2.4" fill="#ffd6a8"/>
      </g>
    </symbol>
  </defs>

  <g id="character">
    <!-- Wings (behind everything) -->
    <g id="wingL" transform="translate(170 338)">
      <path d="M0 0 C-40 -55 -105 -88 -160 -78 C-142 -58 -138 -40 -140 -22 C-116 -32 -98 -22 -92 -8 C-74 -20 -56 -14 -50 2 C-36 -6 -18 -2 0 12 Z" fill="url(#wingGrad)" stroke="#e2b9b0" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M0 4 C-42 -40 -98 -66 -158 -76 M-8 2 C-40 -20 -70 -18 -92 -8 M-4 6 C-26 -6 -40 -6 -50 2" fill="none" stroke="#e7a99a" stroke-width="2" stroke-linecap="round" opacity="0.8"/>
    </g>
    <g id="wingR" transform="translate(230 338) scale(-1 1)">
      <path d="M0 0 C-40 -55 -105 -88 -160 -78 C-142 -58 -138 -40 -140 -22 C-116 -32 -98 -22 -92 -8 C-74 -20 -56 -14 -50 2 C-36 -6 -18 -2 0 12 Z" fill="url(#wingGrad)" stroke="#e2b9b0" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M0 4 C-42 -40 -98 -66 -158 -76 M-8 2 C-40 -20 -70 -18 -92 -8 M-4 6 C-26 -6 -40 -6 -50 2" fill="none" stroke="#e7a99a" stroke-width="2" stroke-linecap="round" opacity="0.8"/>
    </g>

    <!-- Back hair & twin tails follow the head with less parallax -->
    <g id="backHair">
      <path d="M200 74 C118 74 94 142 98 214 C102 300 84 380 76 462 C72 496 98 512 116 498 C134 484 126 440 154 404 L246 404 C274 440 266 484 284 498 C302 512 328 496 324 462 C316 380 298 300 302 214 C306 142 282 74 200 74 Z" fill="url(#hairGrad)"/>
    </g>
    <g id="tailL" transform="translate(116 150)">
      <path d="M0 0 C-34 22 -54 84 -46 154 C-40 214 -64 276 -56 336 C-50 378 -24 398 -16 366 C-8 326 -32 276 -20 214 C-8 152 14 84 20 18 Z" fill="url(#tailGrad)"/>
      <path d="M-6 30 C-26 90 -30 150 -26 210" stroke="#ffc59c" stroke-width="3" fill="none" opacity="0.55" stroke-linecap="round"/>
    </g>
    <g id="tailR" transform="translate(284 150) scale(-1 1)">
      <path d="M0 0 C-34 22 -54 84 -46 154 C-40 214 -64 276 -56 336 C-50 378 -24 398 -16 366 C-8 326 -32 276 -20 214 C-8 152 14 84 20 18 Z" fill="url(#tailGrad)"/>
      <path d="M-6 30 C-26 90 -30 150 -26 210" stroke="#ffc59c" stroke-width="3" fill="none" opacity="0.55" stroke-linecap="round"/>
    </g>

    <!-- Body -->
    <g id="body">
      <path d="M134 452 C112 518 98 566 92 600 L308 600 C302 566 288 518 266 452 Z" fill="#ead3b2"/>
      <path d="M98 584 C150 596 250 596 302 584 L306 600 L94 600 Z" fill="#b5694a"/>
      <g id="torso">
        <path d="M150 298 C138 340 140 404 148 462 L252 462 C260 404 262 340 250 298 C236 290 164 290 150 298 Z" fill="#fff5e8"/>
        <path d="M156 358 C153 400 153 432 160 464 L240 464 C247 432 247 400 244 358 C228 372 172 372 156 358 Z" fill="#7b4a33"/>
        <path d="M178 376 L222 392 M222 376 L178 392 M180 400 L220 414 M220 400 L180 414 M182 424 L218 436 M218 424 L182 436" stroke="#c58a62" stroke-width="2" stroke-linecap="round"/>
        <use href="#sunburst" x="188" y="440" width="24" height="24"/>
        <path d="M156 358 C172 372 228 372 244 358" fill="none" stroke="#3b2250" stroke-width="3"/>
        <!-- jabot ruffles -->
        <path d="M184 316 C176 330 186 338 178 352 C192 348 196 360 200 366 C204 360 208 348 222 352 C214 338 224 330 216 316 Z" fill="#fffaf2" stroke="#ecd9c4" stroke-width="1.5"/>
        <path d="M184 306 C192 300 196 312 200 312 C204 312 208 300 216 306 C214 316 206 316 200 314 C194 316 186 316 184 306 Z" fill="#e8734a"/>
        <circle cx="200" cy="311" r="4" fill="#ffd6a8"/>
      </g>
      <!-- sleeves and left arm -->
      <path d="M152 300 C118 304 104 336 112 366 C126 382 148 372 158 352 Z" fill="#fff5e8" stroke="#ecd9c4" stroke-width="1.5"/>
      <path d="M248 300 C282 304 296 336 288 366 C274 382 252 372 242 352 Z" fill="#fff5e8" stroke="#ecd9c4" stroke-width="1.5"/>
      <path d="M118 362 C112 402 116 440 126 470" fill="none" stroke="#ffe3d3" stroke-width="15" stroke-linecap="round"/>
      <circle cx="127" cy="476" r="9" fill="#ffe3d3"/>
      <!-- neck & choker -->
      <path d="M186 248 L186 300 Q200 308 214 300 L214 248 Z" fill="#ffe3d3"/>
      <path d="M186 262 Q200 274 214 262 L214 250 L186 250 Z" fill="#f6c7b4"/>
      <path d="M185 278 Q200 286 215 278 L215 286 Q200 294 185 286 Z" fill="#3b2250"/>
      <path d="M200 290 C196 285 190 288 193 293 L200 299 L207 293 C210 288 204 285 200 290 Z" fill="#e8734a"/>
    </g>

    <!-- Head -->
    <g id="head">
      <g id="ears">
        <path d="M132 196 C116 186 104 176 98 160 C114 164 126 172 136 180 Z" fill="#ffe3d3" stroke="#f3c2ae" stroke-width="1.5"/>
        <path d="M268 196 C284 186 296 176 302 160 C286 164 274 172 264 180 Z" fill="#ffe3d3" stroke="#f3c2ae" stroke-width="1.5"/>
      </g>
      <path id="face" d="M132 168 C130 226 150 264 200 274 C250 264 270 226 268 168 C268 120 238 98 200 98 C162 98 132 120 132 168 Z" fill="#ffe8da"/>
      <path d="M134 150 C160 176 240 176 266 150 L266 180 C240 200 160 200 134 180 Z" fill="url(#skinShade)" opacity="0.6"/>
      <g id="features">
        <ellipse id="blushL" cx="158" cy="226" rx="16" ry="7" fill="#ff8fa3"/>
        <ellipse id="blushR" cx="242" cy="226" rx="16" ry="7" fill="#ff8fa3"/>
        <!-- Left eye -->
        <g transform="translate(166 200)">
          <g id="eyeOpenL">
            <g clip-path="url(#eyeClipL)">
              <g id="eyeScaleL">
                <path d="M-25 4 C-25 -21 22 -25 26 -1 C25 22 -22 25 -25 4 Z" fill="#fffdfb"/>
                <g id="irisL">
                  <circle r="17" fill="url(#irisGrad)"/>
                  <circle r="17" fill="none" stroke="#4a2366" stroke-width="2"/>
                  <ellipse rx="6" ry="9" cy="1" fill="#3a1a4f"/>
                  <ellipse cx="-6" cy="-8" rx="5" ry="5.5" fill="#fff"/>
                  <circle cx="7" cy="7" r="2.4" fill="#fff" opacity="0.9"/>
                  <use href="#sunburst" x="1" y="-14" width="9" height="9" opacity="0.85"/>
                </g>
              </g>
            </g>
            <path id="lashL" d="M26 -4 C16 -24 -20 -26 -28 0 L-35 -7" fill="none" stroke="#3b2250" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M-18 20 C-6 26 10 24 18 18" fill="none" stroke="#a46a7a" stroke-width="1.6" stroke-linecap="round" opacity="0.7"/>
          </g>
          <path id="eyeSmileL" d="M-22 6 C-12 -10 12 -10 22 6" fill="none" stroke="#3b2250" stroke-width="4.5" stroke-linecap="round" opacity="0"/>
        </g>
        <!-- Right eye -->
        <g transform="translate(234 200)">
          <g id="eyeOpenR">
            <g clip-path="url(#eyeClipR)">
              <g id="eyeScaleR">
                <path d="M25 4 C25 -21 -22 -25 -26 -1 C-25 22 22 25 25 4 Z" fill="#fffdfb"/>
                <g id="irisR">
                  <circle r="17" fill="url(#irisGrad)"/>
                  <circle r="17" fill="none" stroke="#4a2366" stroke-width="2"/>
                  <ellipse rx="6" ry="9" cy="1" fill="#3a1a4f"/>
                  <ellipse cx="-6" cy="-8" rx="5" ry="5.5" fill="#fff"/>
                  <circle cx="7" cy="7" r="2.4" fill="#fff" opacity="0.9"/>
                  <use href="#sunburst" x="1" y="-14" width="9" height="9" opacity="0.85"/>
                </g>
              </g>
            </g>
            <path id="lashR" d="M-26 -4 C-16 -24 20 -26 28 0 L35 -7" fill="none" stroke="#3b2250" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M18 20 C6 26 -10 24 -18 18" fill="none" stroke="#a46a7a" stroke-width="1.6" stroke-linecap="round" opacity="0.7"/>
          </g>
          <path id="eyeSmileR" d="M-22 6 C-12 -10 12 -10 22 6" fill="none" stroke="#3b2250" stroke-width="4.5" stroke-linecap="round" opacity="0"/>
        </g>
        <!-- Brows -->
        <g transform="translate(166 164)"><path id="browL" d="M-20 4 C-10 -4 10 -6 20 -1" fill="none" stroke="#b3532f" stroke-width="4" stroke-linecap="round"/></g>
        <g transform="translate(234 164)"><path id="browR" d="M20 4 C10 -4 -10 -6 -20 -1" fill="none" stroke="#b3532f" stroke-width="4" stroke-linecap="round"/></g>
        <!-- Mouth -->
        <g transform="translate(200 244)">
          <path id="mouthInner" d="" fill="#8a2f45"/>
          <ellipse id="tongue" cx="0" cy="6" rx="6" ry="3.5" fill="#ff8da1" opacity="0"/>
          <path id="mouthLine" d="" fill="none" stroke="#8c3b3b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M3 -1 L5 3 L7 -1" fill="#fff" opacity="0.9" id="fang"/>
        </g>
        <path id="sweat" d="M262 150 C258 160 256 166 260 170 C264 174 270 170 268 164 C267 160 264 156 262 150 Z" fill="#9fd3ff" stroke="#6fb6f0" stroke-width="1.2" opacity="0"/>
      </g>
      <!-- Side locks -->
      <path id="sideL" d="M134 140 C116 196 118 254 136 300 C142 268 142 222 150 178 Z" fill="url(#hairFrontGrad)"/>
      <path id="sideR" d="M266 140 C284 196 282 254 264 300 C258 268 258 222 250 178 Z" fill="url(#hairFrontGrad)"/>
      <!-- Bangs -->
      <g id="bangs">
        <path d="M126 176 C118 118 150 80 200 78 C252 80 284 118 274 178 C264 150 252 140 242 132 C246 152 238 170 228 180 C226 156 216 140 206 132 C208 152 198 172 184 182 C186 162 180 146 172 138 C168 158 156 170 142 178 C148 160 148 146 152 136 C142 146 132 160 126 176 Z" fill="url(#hairFrontGrad)"/>
        <path d="M210 82 C224 110 218 142 198 170 C208 140 208 110 198 86 Z" fill="#8e5bd6"/>
        <path d="M160 96 C170 90 184 88 196 88" stroke="#ffd0ae" stroke-width="4" fill="none" stroke-linecap="round" opacity="0.7"/>
      </g>
      <!-- Horns -->
      <g id="horns">
        <path d="M150 112 C134 88 126 62 134 32 C142 56 158 76 176 94 Z" fill="url(#hornGrad)" stroke="#d8c6e8" stroke-width="1.5"/>
        <path d="M250 112 C266 88 274 62 266 32 C258 56 242 76 224 94 Z" fill="url(#hornGrad)" stroke="#d8c6e8" stroke-width="1.5"/>
        <path d="M142 90 L154 86 M140 74 L150 70 M258 90 L246 86 M260 74 L250 70" stroke="#d8c6e8" stroke-width="1.6" stroke-linecap="round"/>
      </g>
      <!-- Ahoge (heart) and sunburst hair clip -->
      <path id="ahoge" d="M200 82 C194 62 176 56 172 68 C168 80 188 82 200 82 C210 74 220 62 214 54" fill="none" stroke="#f2804f" stroke-width="5" stroke-linecap="round"/>
      <use href="#sunburst" x="238" y="96" width="30" height="30"/>
      <g fill="#e8734a">
        <path d="M108 144 L122 150 L108 158 Z M128 144 L114 150 L128 158 Z"/>
        <path d="M292 144 L278 150 L292 158 Z M272 144 L286 150 L272 158 Z"/>
      </g>
    </g>

    <!-- Right arm (drawn above the head so the hand can reach the chin when thinking) -->
    <g id="armR">
      <path id="armRPath" d="" fill="none" stroke="#ffe3d3" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
      <circle id="handR" r="9" fill="#ffe3d3"/>
      <path id="cuffR" d="" fill="none" stroke="#fff5e8" stroke-width="17" stroke-linecap="round"/>
    </g>
  </g>
</svg>`

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

export class PlaceholderRenderer implements AvatarRenderer {
  readonly info: RendererInfo = {
    kind: 'placeholder',
    name: 'Development placeholder (not Live2D)',
    supportedParams: [],
    expressions: [],
    motionGroups: {}
  }
  private root: HTMLDivElement
  private svg: SVGSVGElement
  private nodes = new Map<string, SVGElement>()
  private tailSpringL = new Spring(0)
  private tailSpringR = new Spring(0)
  private prevAngleX = 0

  constructor(container: HTMLElement) {
    this.root = document.createElement('div')
    this.root.className = 'placeholder-root'
    this.root.innerHTML = SVG
    container.appendChild(this.root)
    this.svg = this.root.querySelector('svg')!
    for (const n of this.root.querySelectorAll<SVGElement>('[id]')) this.nodes.set(n.id, n)
  }

  private set(id: string, attr: string, value: string | number): void {
    this.nodes.get(id)?.setAttribute(attr, String(value))
  }

  apply({ params: p }: AnimatorOutput, dt: number): void {
    const ax = p.angleX ?? 0
    const ay = p.angleY ?? 0
    const az = p.angleZ ?? 0
    const breath = p.breath ?? 0

    // Body
    this.set('body', 'transform', `translate(${(p.bodyAngleX ?? 0) * 1.2} 0) rotate(${-(p.bodyAngleZ ?? 0) * 0.8} 200 470)`)
    this.set('torso', 'transform', `translate(0 ${-breath * 2}) scale(1 ${1 + breath * 0.012})`)

    // Head: rotation around the neck plus parallax layers
    const hx = ax * 0.45
    const hy = -ay * 0.35 - breath * 2
    this.set('head', 'transform', `translate(${hx} ${hy}) rotate(${-az} 200 272)`)
    this.set('features', 'transform', `translate(${ax * 0.32} ${-ay * 0.22})`)
    this.set('bangs', 'transform', `translate(${ax * 0.48} ${-ay * 0.3})`)
    this.set('horns', 'transform', `translate(${ax * 0.22} ${-ay * 0.12})`)
    this.set('ahoge', 'transform', `translate(${ax * 0.5} ${-ay * 0.32}) rotate(${(p.tailSway ?? 0) * 8} 200 82)`)
    this.set('ears', 'transform', `translate(${-ax * 0.12} 0)`)
    this.set('sideL', 'transform', `translate(${ax * 0.2} 0)`)
    this.set('sideR', 'transform', `translate(${ax * 0.2} 0)`)
    this.set('backHair', 'transform', `translate(${hx * 0.7 - ax * 0.15} ${hy * 0.8}) rotate(${-az * 0.6} 200 272)`)

    // Twin tails: damped pendulum that lags behind head motion
    const vel = dt > 0 ? (ax - this.prevAngleX) / dt : 0
    this.prevAngleX = ax
    const sway = (p.tailSway ?? 0) * 6
    const tl = this.tailSpringL.step(az * 0.7 + sway - vel * 0.25, 0.35, dt)
    const tr = this.tailSpringR.step(az * 0.7 + sway - vel * 0.25, 0.42, dt)
    this.set('tailL', 'transform', `translate(${116 + hx * 0.8} ${150 + hy * 0.8}) rotate(${-tl})`)
    this.set('tailR', 'transform', `translate(${284 + hx * 0.8} ${150 + hy * 0.8}) scale(-1 1) rotate(${tr})`)

    // Wings
    this.set('wingL', 'transform', `translate(${170 + (p.bodyAngleX ?? 0)} 338) rotate(${(p.wingL ?? 0) * 14})`)
    this.set('wingR', 'transform', `translate(${230 + (p.bodyAngleX ?? 0)} 338) scale(-1 1) rotate(${(p.wingR ?? 0) * 14})`)

    // Eyes: lids close by scaling the eye clip from the bottom edge
    const eye = (side: 'L' | 'R', open: number, smile: number): void => {
      const o = Math.max(0.02, Math.min(1.15, open))
      const lidT = `translate(0 22) scale(1 ${o}) translate(0 -22)`
      this.set(`eyeShape${side}`, 'transform', lidT)
      this.set(`lash${side}`, 'transform', `translate(0 ${(1 - Math.min(1, o)) * 24})`)
      this.set(`eyeOpen${side}`, 'opacity', 1 - smile)
      this.set(`eyeSmile${side}`, 'opacity', smile)
    }
    eye('L', p.eyeLOpen ?? 1, Math.min(1, (p.eyeLSmile ?? 0) * 1.1))
    eye('R', p.eyeROpen ?? 1, Math.min(1, (p.eyeRSmile ?? 0) * 1.1))
    const gx = (p.eyeBallX ?? 0) * 8
    const gy = -(p.eyeBallY ?? 0) * 6
    this.set('irisL', 'transform', `translate(${gx} ${gy})`)
    this.set('irisR', 'transform', `translate(${gx} ${gy})`)

    // Brows
    this.set('browL', 'transform', `translate(0 ${-(p.browLY ?? 0) * 7}) rotate(${-(p.browLAngle ?? 0) * 12})`)
    this.set('browR', 'transform', `translate(0 ${-(p.browRY ?? 0) * 7}) rotate(${(p.browRAngle ?? 0) * 12})`)

    // Mouth: shape built from open/form and vowel weights
    const open = p.mouthOpenY ?? 0
    const form = p.mouthForm ?? 0
    const halfW = 9 + form * 2.5 + (p.mouthA ?? 0) * 2 + (p.mouthI ?? 0) * 3 + (p.mouthE ?? 0) * 2 - (p.mouthU ?? 0) * 4 - (p.mouthO ?? 0) * 2
    const cy = -form * 3.5
    const h = open * 15 + (p.mouthO ?? 0) * 2
    if (h < 1.2) {
      this.set('mouthLine', 'd', `M${-halfW} ${cy} Q0 ${cy + form * 6} ${halfW} ${cy}`)
      this.set('mouthInner', 'd', '')
      this.set('tongue', 'opacity', 0)
    } else {
      const d = `M${-halfW} ${cy} Q0 ${cy - 2 + form * 2} ${halfW} ${cy} Q${halfW * 0.7} ${h + 2} 0 ${h + 3} Q${-halfW * 0.7} ${h + 2} ${-halfW} ${cy} Z`
      this.set('mouthInner', 'd', d)
      this.set('mouthLine', 'd', d)
      this.set('tongue', 'opacity', open > 0.3 ? 1 : 0)
      this.set('tongue', 'cy', h * 0.7)
    }
    this.set('fang', 'transform', `translate(0 ${cy})`)

    // Blush, sweat
    this.set('blushL', 'opacity', 0.25 + (p.cheek ?? 0) * 0.6)
    this.set('blushR', 'opacity', 0.25 + (p.cheek ?? 0) * 0.6)
    this.set('sweat', 'opacity', p.sweat ?? 0)

    // Right arm: rest at the hip ↔ hand to chin ("thinking")
    const t = p.armThink ?? 0
    const shoulder = { x: 282 + (p.bodyAngleX ?? 0), y: 352 }
    const elbow = { x: lerp(292, 300, t), y: lerp(418, 330, t) }
    const hand = { x: lerp(276, 236 + hx + ax * 0.3, t), y: lerp(474, 266 + hy, t) }
    this.set('armRPath', 'd', `M${shoulder.x} ${shoulder.y} L${elbow.x} ${elbow.y} L${hand.x} ${hand.y}`)
    this.set('handR', 'cx', hand.x)
    this.set('handR', 'cy', hand.y)
    this.set('cuffR', 'd', `M${lerp(elbow.x, hand.x, 0.7)} ${lerp(elbow.y, hand.y, 0.7)} L${lerp(elbow.x, hand.x, 0.74)} ${lerp(elbow.y, hand.y, 0.74)}`)
  }

  hitTest(x: number, y: number): boolean {
    const el = document.elementFromPoint(x, y)
    return !!el && !!el.closest('#character')
  }

  headAnchor(): { x: number; y: number } {
    const m = this.svg.getScreenCTM()
    if (!m) return { x: window.innerWidth / 2, y: window.innerHeight * 0.15 }
    const pt = new DOMPoint(200, 40).matrixTransform(m)
    return { x: pt.x, y: pt.y }
  }

  resize(): void {
    // SVG scales with its container.
  }

  destroy(): void {
    this.root.remove()
  }
}
