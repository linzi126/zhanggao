import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { spawnSync } from 'node:child_process'
await mkdir('.offline-run', { recursive: true })
const sources = ['src/App.vue', 'src/components/GrowthChart.vue', 'src/domain.ts', 'src/backup.ts', 'src/db.ts', 'src/reminder.ts', 'src/main.ts', 'vite.config.ts', 'vitest.config.ts', 'playwright.config.ts', 'tests/db.test.ts', 'tests/e2e/app.spec.ts']
for (const [i, path] of sources.entries()) {
  const file = await readFile(path, 'utf8')
  const source = path.endsWith('.vue') ? file.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1] : file
  if (!source) throw new Error(`Missing script: ${path}`)
  const output = `.offline-run/syntax-${i}.mjs`
  await writeFile(output, stripTypeScriptTypes(source))
  const result = spawnSync(process.execPath, ['--check', output], { encoding: 'utf8' })
  if (result.status) throw new Error(`${path}: ${result.stderr}`)
  console.log(`JavaScript syntax OK: ${path}`)
}
console.log('Syntax checks do not replace Vue template compilation or TypeScript type checking.')
