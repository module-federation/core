import { getRequiredVersionFromDescriptionFile } from '../src';

describe('getRequiredVersionFromDescriptionFile', () => {
  it.each([
    ['^1.0.0', '^1.0.0'],
    [' ~1.2.0 ', '~1.2.0'],
    ['github:org/repo#semver:^1.2.0', '^1.2.0'],
    ['git+https://github.com/org/repo.git#semver:~1.0.0', '~1.0.0'],
    ['org/repo#v1.2.0', 'v1.2.0'],
    ['vercel/next.js', 'vercel/next.js'],
    ['vercel/next.js#canary', 'vercel/next.js#canary'],
    ['1org/repo#main', '1org/repo#main'],
    ['vuejs/core#v3.5.0', 'vuejs/core#v3.5.0'],
    ['vitejs/vite#semver:^7.0.0', 'vitejs/vite#semver:^7.0.0'],
    ['vuejs/core#v3.5.0-RC.1', 'vuejs/core#v3.5.0-RC.1'],
    ['github:org/repo#main', 'main'],
    ['github:org/repo#feature/metro', 'feature/metro'],
    [
      'git+https://github.com/org/repo.git#1234567890abcdef1234567890abcdef12345678',
      '1234567890abcdef1234567890abcdef12345678',
    ],
    ['github:org/repo#1234567', '1234567'],
    ['github:org/repo#semver:1234567', '1234567'],
    ['github:org/repo#semver:^2.0.0', '^2.0.0'],
    ['github:org/repo#v2.1.0', 'v2.1.0'],
    ['github:org/repo#semver:2.1.0-RC.1', '2.1.0-rc.1'],
    ['git+https://github.com/org/repo.git#v2.1.0-RC.1', 'v2.1.0-rc.1'],
    ['github:org/repo#semver:not-a-range', 'not-a-range'],
    ['github:org/repo#semver:', 'semver:'],
    ['https://github.com/org/repo/tree/v1.2.3-rc.1#v1.2.3-RC.1', 'v1.2.3-rc.1'],
    ['https://github.com/org/repo/tree/main', 'main'],
    ['workspace:*', ''],
    ['workspace:^1.0.0', ''],
    ['npm:other@^1.0.0', ''],
  ])('reads the range %j as %j', (range, expected) => {
    expect(
      getRequiredVersionFromDescriptionFile(
        { dependencies: { pkg: range } },
        'pkg',
      ),
    ).toBe(expected);
  });

  it('prefers optional, then regular, then peer, then dev dependencies', () => {
    const fields = [
      'optionalDependencies',
      'dependencies',
      'peerDependencies',
      'devDependencies',
    ];
    const ranges = fields.map((field) =>
      getRequiredVersionFromDescriptionFile(
        Object.fromEntries(
          fields
            .slice(fields.indexOf(field))
            .map((other) => [other, { pkg: `^${fields.indexOf(other)}.0.0` }]),
        ),
        'pkg',
      ),
    );

    expect(ranges).toEqual(['^0.0.0', '^1.0.0', '^2.0.0', '^3.0.0']);
  });

  it('returns undefined for a package the description file does not list', () => {
    expect(
      getRequiredVersionFromDescriptionFile(
        { dependencies: { other: '^1.0.0' } },
        'pkg',
      ),
    ).toBeUndefined();
  });
});
