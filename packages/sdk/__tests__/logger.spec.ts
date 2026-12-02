import { jest } from '@jest/globals';
import { createLogger } from '../src/logger';

describe('logger delegation and stack output', () => {
  const previousDebug = process.env.FEDERATION_DEBUG;

  beforeEach(() => {
    delete process.env.FEDERATION_DEBUG;
    localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (previousDebug === undefined) {
      delete process.env.FEDERATION_DEBUG;
    } else {
      process.env.FEDERATION_DEBUG = previousDebug;
    }
  });

  it.each([
    ['log', 'info'],
    ['info', 'log'],
    ['warn', 'info'],
    ['warn', 'log'],
    ['error', 'warn'],
    ['error', 'log'],
  ] as const)(
    'keeps %s fallback to delegate %s before console',
    (method, fallback) => {
      const logger = createLogger('[test]');
      const handler = jest.fn();
      const delegate = { [fallback]: handler };
      const consoleHandler = jest
        .spyOn(console, method)
        .mockImplementation(() => {});
      const payload = { value: 1 };
      logger.setDelegate(delegate);

      logger[method](payload);

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith('[test]', payload);
      expect(handler.mock.contexts[0]).toBe(delegate);
      expect(consoleHandler).not.toHaveBeenCalled();
    },
  );

  it('exhausts the delegate methods in order before falling back to console', () => {
    const reads: string[] = [];
    const logger = createLogger('[test]');
    const delegate = Object.fromEntries(
      ['warn', 'info', 'log'].map((key) => [key, undefined]),
    );
    for (const key of Object.keys(delegate)) {
      Object.defineProperty(delegate, key, {
        get() {
          reads.push(key);
          return undefined;
        },
      });
    }
    const handler = jest.spyOn(console, 'warn').mockImplementation(() => {});
    logger.setDelegate(delegate);

    logger.warn('message');

    expect(reads).toEqual(['warn', 'info', 'log']);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith('[test]', 'message');
    expect(handler.mock.contexts[0]).toBe(console);
  });

  it('uses the first available delegate method and propagates its failure', () => {
    const logger = createLogger('[test]');
    const failure = new Error('delegate failure');
    const warn = jest.fn(() => {
      throw failure;
    });
    const info = jest.fn();
    const consoleHandler = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => {});
    logger.setDelegate({ warn, info });

    expect(() => logger.warn('message')).toThrow(failure);
    expect(info).not.toHaveBeenCalled();
    expect(consoleHandler).not.toHaveBeenCalled();
  });

  it('keeps debug disabled without capturing a stack', () => {
    const logger = createLogger('[test]');
    const handler = jest.fn();
    logger.setDelegate({ debug: handler });
    const error = jest.spyOn(globalThis, 'Error');

    logger.debug('message');

    expect(handler).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('filters internal stack frames literally and limits output to five user frames', () => {
    process.env.FEDERATION_DEBUG = 'true';
    const logger = createLogger('[test]');
    const handler = jest.fn();
    const delegate = { log: handler };
    logger.setDelegate(delegate);
    const internalFrames = [
      'logger.ts',
      'logger.js',
      'captureStackTrace',
      'Logger.emit',
      'Logger.log',
      'Logger.info',
      'Logger.warn',
      'Logger.error',
      'Logger.debug',
    ].map((name) => `    at ${name} (internal:1:1)`);
    const userFrames = [
      '    at loggerXts (app:1:1)',
      '    at LoggerXlog (app:2:1)',
      '    at first (app:3:1)',
      '    at second (app:4:1)',
      '    at third (app:5:1)',
      '    at omitted (app:6:1)',
    ];
    jest.spyOn(globalThis, 'Error').mockImplementation(
      () =>
        ({
          stack: ['Error', ...internalFrames, ...userFrames].join('\n'),
        }) as Error,
    );

    logger.debug('message');

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(
      '[test]',
      'message',
      `Stack trace:\n${userFrames.slice(0, 5).join('\n')}`,
    );
    expect(handler.mock.contexts[0]).toBe(delegate);
  });

  it('keeps the original arguments when stack capture fails', () => {
    process.env.FEDERATION_DEBUG = 'true';
    const logger = createLogger('[test]');
    const handler = jest.fn();
    logger.setDelegate({ info: handler });
    jest.spyOn(globalThis, 'Error').mockImplementation(() => {
      throw 'stack unavailable';
    });

    logger.info('message');

    expect(handler).toHaveBeenCalledWith('[test]', 'message');
  });
});
