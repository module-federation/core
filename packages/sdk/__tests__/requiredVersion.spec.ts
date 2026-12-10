import { getRequiredVersionFromDescriptionFile } from '../src';

describe('getRequiredVersionFromDescriptionFile', () => {
  it.each([
    ['^1.0.0', '^1.0.0'],
    [' ~1.2.0 ', '~1.2.0'],
    ['github:org/repo#semver:^1.2.0', '^1.2.0'],
    ['git+https://github.com/org/repo.git#semver:~1.0.0', '~1.0.0'],
    ['org/repo#v1.2.0', 'v1.2.0'],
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
