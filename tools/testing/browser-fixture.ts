import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const nativeRequire = process
  .getBuiltinModule('module')
  .createRequire(__filename);
const { JSDOM } = process
  .getBuiltinModule('module')
  .createRequire(nativeRequire.resolve('jest-environment-jsdom'))('jsdom');

export async function withBrowserFixture<T>(
  run: (fixture: {
    directory: string;
    origin: string;
    requests: string[];
    load: <R>(entry: string, warnings?: string[]) => Promise<R>;
  }) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), 'mf-browser-'));
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    requests.push(request.url!);
    try {
      const file = path.join(
        directory,
        new URL(request.url!, 'http://localhost').pathname,
      );
      response.setHeader(
        'Content-Type',
        file.endsWith('.json')
          ? 'application/json'
          : file.endsWith('.css')
            ? 'text/css'
            : 'text/javascript',
      );
      response.end(await readFile(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as import('node:net').AddressInfo;
  const origin = `http://127.0.0.1:${address.port}/`;
  let window: Window | undefined;
  async function load<T>(entry: string, warnings?: string[]): Promise<T> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const value = await new Promise<T>((resolve, reject) => {
      timeout = setTimeout(
        () => reject(new Error(`Host did not finish loading ${entry}`)),
        10000,
      );
      const browser = new JSDOM(`<script src="${entry}"></script>`, {
        url: origin,
        runScripts: 'dangerously',
        resources: 'usable',
        beforeParse(
          browserWindow: Window & {
            complete?: typeof resolve;
            fail?: typeof reject;
          },
        ) {
          if (warnings)
            browserWindow.console.warn = (...args) =>
              warnings.push(args.map(String).join(' '));
          browserWindow.fetch = fetch;
          browserWindow.complete = resolve;
          browserWindow.fail = reject;
        },
      });
      window = browser.window;
    }).finally(() => {
      clearTimeout(timeout);
      window?.close();
    });
    return value;
  }
  try {
    return await run({ directory, origin, requests, load });
  } finally {
    window?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}
