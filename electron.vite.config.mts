import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

/**
 * Inject a Content-Security-Policy. Production is strict (no inline or remote
 * scripts); dev additionally allows Vite's inline HMR preamble and websocket.
 * shojo: serves the user-supplied Cubism Core and imported model files.
 */
function csp(): Plugin {
  return {
    name: 'shojo-csp',
    transformIndexHtml(html, ctx) {
      const dev = !!ctx.server
      const policy = [
        "default-src 'self'",
        // wasm-unsafe-eval permits WebAssembly compilation only (Cubism Core 5 is WASM), not JS eval.
        `script-src 'self' shojo: 'wasm-unsafe-eval'${dev ? " 'unsafe-inline'" : ''}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: shojo:",
        "media-src 'self' blob: shojo: mediastream:",
        `connect-src 'self' shojo: blob: data:${dev ? ' ws://localhost:* http://localhost:*' : ''}`,
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'"
      ].join('; ')
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    }
  }
}

const alias = { '@shared': resolve(import.meta.dirname, 'src/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    // All npm packages are devDependencies and get bundled, so the packaged app ships no node_modules.
  },
  preload: {
    resolve: { alias },
    build: {
      // Sandboxed preload scripts must be a single CommonJS file.
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } }
    }
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    resolve: { alias },
    plugins: [react(), csp()],
    build: {
      rollupOptions: {
        input: {
          avatar: resolve(import.meta.dirname, 'src/renderer/avatar.html'),
          panel: resolve(import.meta.dirname, 'src/renderer/panel.html')
        }
      }
    }
  }
})
