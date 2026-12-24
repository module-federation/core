import { describe, expect, it } from '@rstest/core';
import { parseCarets, parseTildes } from '../src/utils/semver/parser';
import { satisfy } from '../src/utils/semver';

describe('caret range expansion', () => {
  it.each<[string, string]>([
    ['^0.0.1', '>=0.0.1 <0.0.2-0'],
    ['^0.0.x', '>=0.0.0 <0.1.0-0'],
    ['^0.1.x', '>=0.1.0 <0.2.0-0'],
    ['^0.x', '>=0.0.0 <1.0.0-0'],
    ['^1.2', '>=1.2.0 <2.0.0-0'],
    ['^1.X.3-alpha', '>=1.0.0 <2.0.0-0'],
    ['^1.2.3-alpha.1+build', '>=1.2.3-alpha.1 <2.0.0-0'],
    ['^0.1.2-alpha', '>=0.1.2-alpha <0.2.0-0'],
    ['^0.0.3-alpha', '>=0.0.3-alpha <0.0.4-0'],
    ['^1.2.3+build', '>=1.2.3 <2.0.0-0'],
    ['^X', ''],
    ['^*', ''],
    ['^', '^'],
    ['^01.2.3', '^01.2.3'],
    ['^1..2', '^1..2'],
    ['^ 1.2.3', '^ 1.2.3'],
    ['  ^1.2.3\t^0.0.1  ', '>=1.2.3 <2.0.0-0 >=0.0.1 <0.0.2-0'],
    ['^1.2.3 || ~0.1.2', '>=1.2.3 <2.0.0-0 || ~0.1.2'],
  ])('preserves %j', (range, expected) => {
    expect(parseCarets(range)).toBe(expected);
  });
});

describe('tilde range expansion', () => {
  it.each<[string, string]>([
    ['~0.0.1-alpha', '>=0.0.1-alpha <0.1.0-0'],
    ['~0.0.x', '>=0.0.0 <0.1.0-0'],
    ['~1.x.3-alpha', '>=1.0.0 <2.0.0-0'],
    ['~1.2.x-beta', '>=1.2.0 <1.3.0-0'],
    ['~>1.2', '>=1.2.0 <1.3.0-0'],
    ['~1.2.3-alpha.1+build', '>=1.2.3-alpha.1 <1.3.0-0'],
    ['~1.2.3+build', '>=1.2.3 <1.3.0-0'],
    ['~X', ''],
    ['~*', ''],
    ['~', '~'],
    ['~01.2.3', '~01.2.3'],
    ['~ 1.2.3', '~ 1.2.3'],
    ['  ~1.2.3\t~0.0.1  ', '>=1.2.3 <1.3.0-0 >=0.0.1 <0.1.0-0'],
    ['^1.2.3 || ~0.1.2', '^1.2.3 || >=0.1.2 <0.2.0-0'],
  ])('preserves %j', (range, expected) => {
    expect(parseTildes(range)).toBe(expected);
  });
});

describe('range composition', () => {
  it.each<[string, string, boolean]>([
    ['0.0.2', '^0.0.1', false],
    ['0.0.2', '~0.0.1', true],
    ['1.2.3-beta', '^1.2.3-alpha+build', true],
    ['1.2.3-alpha', '^1.2.3-beta+build', false],
    ['1.2.3+one', '1.2.3+two', true],
    ['2.1.0', '^0.0.1 || ~2.1.0', true],
    ['2.2.0', '^0.0.1 || ~2.1.0', false],
    ['1.2.3', '^ 1.2.3', true],
    ['1.2.3', '~> 1.2.3', true],
    ['1.2.3', '^01.2.3', false],
  ])('satisfy(%j, %j) is %j', (version, range, expected) => {
    expect(satisfy(version, range)).toBe(expected);
  });
});
