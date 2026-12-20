import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, isAbsolute, join } from 'node:path'

const COMPRESSIBLE_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.txt', '.xml'])
const MIN_COMPRESS_BYTES = 1024

/**
 * Emits pre-compressed `.gz` and `.br` siblings for static build assets so any
 * static host/CDN can serve compressed bytes directly without runtime work.
 */
function precompressBuildAssets(): Plugin {
  let outDir = 'dist'
  return {
    name: 'srtpl-precompress-assets',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const absOutDir = isAbsolute(outDir) ? outDir : join(process.cwd(), outDir)
      let totalRaw = 0
      let totalGzip = 0
      let totalBrotli = 0
      let count = 0

      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const fullPath = join(dir, entry.name)
          if (entry.isDirectory()) {
            walk(fullPath)
            continue
          }
          if (!COMPRESSIBLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue
          const size = statSync(fullPath).size
          if (size < MIN_COMPRESS_BYTES) continue
          const raw = readFileSync(fullPath)
          const gz = gzipSync(raw, { level: 9 })
          const br = brotliCompressSync(raw, {
            params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 },
          })
          writeFileSync(`${fullPath}.gz`, gz)
          writeFileSync(`${fullPath}.br`, br)
          totalRaw += size
          totalGzip += gz.length
          totalBrotli += br.length
          count += 1
        }
      }

      walk(absOutDir)
      const pct = (compressed: number) => (totalRaw > 0 ? Math.round((1 - compressed / totalRaw) * 100) : 0)
      console.log(
        `[precompress] ${count} assets -> gzip ${pct(totalGzip)}% smaller, brotli ${pct(totalBrotli)}% smaller`
      )
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), precompressBuildAssets()],
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 40,
            },
            {
              name: 'charts-vendor',
              test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|react-smooth|fast-equals|decimal\.js-light|es-toolkit|immer)[\\/]/,
              priority: 30,
            },
          ],
        },
      },
    },
  },
})
