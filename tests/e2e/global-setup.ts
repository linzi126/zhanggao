import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build, preview } from 'vite'

// Own the preview HTTP server directly so Windows test cleanup does not depend
// on terminating an npm -> cmd -> Vite process tree.
export default async function setup() {
  execFileSync(process.execPath, ['node_modules/vue-tsc/bin/vue-tsc.js', '--noEmit'], { stdio: 'inherit' })
  const outDir = resolve('.offline-run', `dist-${process.env.GROWUP_E2E_RUN_ID}`)
  await build({ build: { outDir } })
  const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: Number(process.env.TEST_PORT || 4173), strictPort: true, open: false } })
  return async () => {
    await new Promise<void>((resolve, reject) => {
      server.httpServer.close(error => error ? reject(error) : resolve())
      if ('closeAllConnections' in server.httpServer && typeof server.httpServer.closeAllConnections === 'function') server.httpServer.closeAllConnections()
    })
  }
}
