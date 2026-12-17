import { prefetch } from '../src/lazy/data-fetch/prefetch';
import * as utils from '../src/lazy/utils';
import logger from '../src/lazy/logger';
import { helpers } from '@module-federation/enhanced/runtime';

// Mock dependencies
jest.mock('../src/lazy/logger');
jest.mock('../src/lazy/utils');
jest.mock('@module-federation/enhanced/runtime', () => ({
  helpers: {
    utils: {
      matchRemoteWithNameAndExpose: jest.fn(),
      getRemoteInfo: jest.fn(),
    },
  },
}));

describe('prefetch', () => {
  let mockInstance: any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockInstance = {
      name: 'host',
      options: {
        version: '1.0.0',
        remotes: [
          {
            name: 'remote1',
            alias: 'remote1_alias',
            entry: 'http://localhost:3001/remoteEntry.js',
          },
        ],
      },
      snapshotHandler: {
        loadRemoteSnapshotInfo: jest.fn(),
      },
      remoteHandler: {
        hooks: {
          lifecycle: {
            generatePreloadAssets: {
              emit: jest.fn(),
            },
          },
        },
      },
    };
  });

  it('should log an error if id is not provided', async () => {
    // @ts-ignore
    await prefetch({ instance: mockInstance });
    expect(logger.error).toHaveBeenCalledWith('id is required for prefetch!');
  });

  it('should log an error if instance is not provided', async () => {
    // @ts-ignore
    await prefetch({ id: 'remote1/component1' });
    expect(logger.error).toHaveBeenCalledWith(
      'instance is required for prefetch!',
    );
  });

  it('should log an error if remote is not found', async () => {
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      undefined,
    );
    await prefetch({ id: 'nonexistent/component', instance: mockInstance });
    expect(logger.error).toHaveBeenCalledWith(
      `Can not found 'nonexistent/component' in instance.options.remotes!`,
    );
  });

  it('should successfully prefetch data and component resources', async () => {
    const mockRemoteInfo = {
      remote: { name: 'remote1', alias: 'remote1_alias' },
      expose: './component1',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
    ).mockResolvedValue({
      remoteSnapshot: {},
      globalSnapshot: {},
    });
    (helpers.utils.getRemoteInfo as jest.Mock).mockReturnValue({});

    const mockDataFetchFn = jest
      .fn()
      .mockResolvedValue({ data: 'prefetched data' });
    const mockGetDataFetchGetter = jest.fn().mockResolvedValue(mockDataFetchFn);
    const mockDataFetchMap = {
      'remote1_alias@remote1/component1': [
        [mockGetDataFetchGetter, 'GET', undefined],
      ],
    };
    (utils.getDataFetchMap as jest.Mock).mockReturnValue(mockDataFetchMap);
    (utils.getDataFetchInfo as jest.Mock).mockReturnValue({
      name: 'remote1',
      alias: 'remote1_alias',
      id: 'remote1/component1',
    });
    (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(
      'remote1_alias@remote1/component1',
    );

    await prefetch({
      id: 'remote1/component1',
      instance: mockInstance,
      dataFetchParams: { some: 'param', isDowngrade: false } as any,
      preloadComponentResource: true,
    });

    expect(
      mockInstance.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit,
    ).toHaveBeenCalled();

    expect(mockGetDataFetchGetter).toHaveBeenCalled();
    await new Promise(process.nextTick);
    expect(mockDataFetchFn).toHaveBeenCalledWith(
      {
        some: 'param',
        _id: 'remote1_alias@remote1/component1',
        isDowngrade: false,
      },
      expect.objectContaining({ isPrefetch: true }),
    );
  });

  it('should handle cases where data fetch info is not available', async () => {
    const mockRemoteInfo = {
      remote: { name: 'remote1', alias: 'remote1_alias' },
      expose: './component1',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
    ).mockResolvedValue({
      remoteSnapshot: {},
      globalSnapshot: {},
    });
    (utils.getDataFetchMap as jest.Mock).mockReturnValue(undefined);
    (utils.getDataFetchInfo as jest.Mock).mockReturnValue(undefined);
    (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(undefined);

    await prefetch({
      id: 'remote1/component1',
      instance: mockInstance,
    });

    expect(utils.getDataFetchItem).not.toHaveBeenCalled();
  });

  it('prefetches via module.getEntry() without init(shareScope) before any component renders', async () => {
    const mockRemoteInfo = {
      remote: { name: 'cms', alias: 'cms' },
      expose: './App',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
    ).mockResolvedValue({
      remoteSnapshot: {
        modules: [
          { moduleName: 'App', modulePath: './App', render: 'bridge' },
          { moduleName: 'App.data.client', modulePath: './App.data.client' },
        ],
      },
      globalSnapshot: {},
    });
    (helpers.utils.getRemoteInfo as jest.Mock).mockReturnValue({});
    const fetchDataSpy = jest.fn().mockResolvedValue({ ok: true });
    const initSpy = jest.fn();
    const getEntrySpy = jest.fn().mockResolvedValue({
      init: initSpy,
      get: jest.fn().mockResolvedValue(() => ({ fetchData: fetchDataSpy })),
    });
    mockInstance.remoteHandler.getRemoteModuleAndOptions = jest
      .fn()
      .mockResolvedValue({
        module: { getEntry: getEntrySpy },
      });
    (utils.getDataFetchMap as jest.Mock).mockReturnValue({});
    (utils.getDataFetchInfo as jest.Mock).mockReturnValue(undefined);
    (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(undefined);

    const res = await prefetch({
      id: 'cms/App',
      instance: mockInstance,
      dataFetchParams: { page: 1 } as any,
    });

    expect(getEntrySpy).toHaveBeenCalledWith('./App.data.client');
    expect(initSpy).not.toHaveBeenCalled();
    expect(fetchDataSpy).toHaveBeenCalledWith(
      { page: 1 },
      expect.objectContaining({ isPrefetch: true }),
    );
    expect(res).toEqual({ ok: true });
  });
});
