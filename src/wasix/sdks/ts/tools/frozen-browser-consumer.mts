import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { createCdpClient } from './browser-cdp.mts';

// Copied into the external app: Vite resolves installed package exports.
const root = process.argv[2];
assert(root, 'browser consumer requires its external app directory');
const packages: { name: string; sqlName: string }[] = JSON.parse(process.argv[3]);
const bm25 = readFileSync(path.join(root, 'pg_textsearch.sql'), 'utf8')
  .split('-- oliphaunt-statement')
  .map((sql) => sql.trim())
  .filter(Boolean);
assert(bm25.length, 'missing BM25 verification statements');
writeFileSync(path.join(root, 'index.html'), '<script type="module" src="/probe.ts"></script>');
writeFileSync(
  path.join(root, 'probe.ts'),
  `
import Default from '@oliphaunt/wasix-ts';
import Worker from '@oliphaunt/wasix-ts/worker';
import { checkExtensions } from './extensions.mts';
${packages.map(({ name }, index) => `import extension${index} from ${JSON.stringify(name)};`).join('\n')}
const bm25 = ${JSON.stringify(bm25)};
const state = document.documentElement.dataset;
state.frozenState = 'running';
(async () => {
  const answers: (string | null)[] = [];
  const requested = [${packages.map(({ sqlName }, index) => `{ extension: extension${index}, sqlName: ${JSON.stringify(sqlName)} }`).join(',')}];
  // Chromium limits synchronous WebAssembly compilation in a Window.
  // Test the size guard for each affected package and run all of them in the worker.
  const direct = [];
  for (const item of requested) {
    const oversized = item.extension.carriers.some(c =>
      c.install.nativeModules.some(module => module.size > 8 * 1024 * 1024));
    if (!oversized) {
      direct.push(item);
      continue;
    }
    let unexpected;
    try {
      unexpected = await Default.open({ extensions: [item.extension] });
    } catch (error) {
      if (error instanceof TypeError && error.message.includes('larger than 8 MiB') &&
          error.message.includes('@oliphaunt/wasix-ts/worker')) continue;
      throw error;
    }
    await unexpected.close();
    throw new Error('Chromium Window accepted an oversized native module');
  }
  for (const [Oliphaunt, inputs] of [[Default, direct], [Worker, requested]] as const) {
    const db = await Oliphaunt.open({ extensions: inputs.map(item => item.extension) });
    try {
      await checkExtensions(db, inputs.map(item => item.sqlName));
      if (inputs.some(item => item.sqlName === 'pg_textsearch')) {
        for (const sql of bm25) await db.exec(sql);
        console.info('BM25 checks passed', Oliphaunt === Default ? 'Window' : 'Worker');
      }
      answers.push((await db.queryRaw('SELECT 42::int AS answer')).getText(0, 'answer'));
    }
    finally { await db.close(); }
  }
  state.frozenAnswers = JSON.stringify(answers);
  state.frozenState = 'passed';
})().catch(error => {
  state.frozenState = 'failed';
  state.frozenError = String(error);
});
`,
);
const vite = await createServer({
  root,
  configFile: false,
  // Keep asset-owning ESM modules beside the archives addressed by import.meta.url.
  optimizeDeps: {
    exclude: [
      '@oliphaunt/wasix-ts',
      '@oliphaunt/liboliphaunt-wasix',
      ...packages.map(({ name }) => name),
    ],
  },
  worker: { format: 'es' },
  server: {
    host: '127.0.0.1',
    port: 0,
    hmr: false,
    watch: null,
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
});
let chrome: ChildProcess | undefined;
let socket: WebSocket | undefined;
let chromeFailure: Error | undefined;
const log = openSync(path.join(root, 'chrome.log'), 'w');
try {
  await vite.listen();
  const address = vite.httpServer?.address();
  assert(address && typeof address !== 'string', 'Vite consumer requires a TCP address');
  const profile = path.join(root, 'chrome-profile');
  mkdirSync(profile);
  chrome = spawn(
    'google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', log, log] },
  );
  chrome.once('error', (error) => {
    chromeFailure = error;
  });
  const activePort = path.join(profile, 'DevToolsActivePort');
  const startupDeadline = Date.now() + 60_000;
  while (!existsSync(activePort)) {
    if (chromeFailure) throw chromeFailure;
    if (chrome.exitCode !== null || Date.now() >= startupDeadline)
      throw new Error('Chrome did not expose its consumer debugging endpoint');
    await delay(200);
  }
  const debuggingPort = Number(readFileSync(activePort, 'utf8').split('\n')[0]);
  const pages: { type: string; webSocketDebuggerUrl?: string }[] = await (
    await fetch(`http://127.0.0.1:${debuggingPort}/json/list`, {
      signal: AbortSignal.timeout(5000),
    })
  ).json();
  const page = pages.find((entry) => entry.type === 'page');
  assert(page?.webSocketDebuggerUrl, 'Chrome consumer requires a page target');
  const connection = new WebSocket(page.webSocketDebuggerUrl);
  socket = connection;
  await new Promise<void>((resolve, reject) => {
    connection.addEventListener('open', () => resolve(), { once: true });
    connection.addEventListener('error', reject, { once: true });
  });
  const deadline = Date.now() + 600_000;
  const failures: string[] = [];
  const cdp = createCdpClient(socket, (failure) => failures.push(failure), deadline);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${address.port}/` });
  // Poll outside the page so navigation cannot destroy an awaited JS promise.
  let passed = false;
  while (Date.now() < deadline) {
    if (failures.length) throw new Error(failures.at(-1));
    const result = await cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify(document.documentElement?.dataset ?? {})',
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    const state = JSON.parse(result.result?.value ?? '{}');
    if (state.frozenState === 'failed') throw new Error(state.frozenError);
    if (state.frozenState === 'passed') {
      assert.deepEqual(JSON.parse(state.frozenAnswers), ['42', '42']);
      passed = true;
      break;
    }
    await delay(200);
  }
  assert(passed, 'installed browser module timed out');
  console.log(
    'Installed browser default and worker exports loaded extensions and executed queries',
  );
} finally {
  socket?.close();
  chrome?.kill('SIGKILL');
  await vite.close();
  closeSync(log);
}
