// Core calculations and Web Crypto can be tested without downloading packages.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { spawnSync } from 'node:child_process'
await mkdir(new URL('../.offline-run', import.meta.url), { recursive: true })
for (const name of ['domain', 'backup', 'reminder']) {
  let source = stripTypeScriptTypes(await readFile(new URL(`../src/${name}.ts`, import.meta.url), 'utf8'))
  source = source.replace("'./data/wst423-2022.json'", "'../src/data/wst423-2022.json' with { type: 'json' }").replaceAll("'./domain'", "'./domain.mjs'")
  await writeFile(new URL(`../.offline-run/${name}.mjs`, import.meta.url), source)
}
const result = spawnSync(process.execPath, ['--test', 'tests/core.node.test.mjs'], { stdio: 'inherit', cwd: new URL('../', import.meta.url) })
process.exit(result.status ?? 1)
