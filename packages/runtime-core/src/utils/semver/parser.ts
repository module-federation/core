// fork from https://github.com/originjs/vite-plugin-federation/blob/v1.1.12/packages/lib/src/utils/semver/index.ts
// Copyright (c)
// vite-plugin-federation is licensed under Mulan PSL v2.
// You can use this software according to the terms and conditions of the Mulan PSL v2.
// You may obtain a copy of Mulan PSL v2 at:
//      http://license.coscl.org.cn/MulanPSL2
// THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY OR FIT FOR A PARTICULAR PURPOSE.
// See the Mulan PSL v2 for more details.

import { isXVersion, parseRegex } from './utils';
import {
  caret,
  caretTrim,
  comparatorTrim,
  gte0,
  hyphenRange,
  star,
  tilde,
  tildeTrim,
  xRange,
} from './constants';

export function parseHyphen(range: string): string {
  return range.replace(
    parseRegex(hyphenRange),
    (
      _range,
      from,
      fromMajor,
      fromMinor,
      fromPatch,
      _fromPreRelease,
      _fromBuild,
      to,
      toMajor,
      toMinor,
      toPatch,
      toPreRelease,
    ) => {
      if (isXVersion(fromMajor)) {
        from = '';
      } else if (isXVersion(fromMinor)) {
        from = `>=${fromMajor}.0.0`;
      } else if (isXVersion(fromPatch)) {
        from = `>=${fromMajor}.${fromMinor}.0`;
      } else {
        from = `>=${from}`;
      }

      if (isXVersion(toMajor)) {
        to = '';
      } else if (isXVersion(toMinor)) {
        to = `<${Number(toMajor) + 1}.0.0-0`;
      } else if (isXVersion(toPatch)) {
        to = `<${toMajor}.${Number(toMinor) + 1}.0-0`;
      } else if (toPreRelease) {
        to = `<=${toMajor}.${toMinor}.${toPatch}-${toPreRelease}`;
      } else {
        to = `<=${to}`;
      }

      return `${from} ${to}`.trim();
    },
  );
}

export function parseComparatorTrim(range: string): string {
  return range.replace(parseRegex(comparatorTrim), '$1$2$3');
}

export function parseTildeTrim(range: string): string {
  return range.replace(parseRegex(tildeTrim), '$1~');
}

export function parseCaretTrim(range: string): string {
  return range.replace(parseRegex(caretTrim), '$1^');
}

function boundedRange(
  major: string,
  minor: string | number,
  patch: string | number,
  preRelease: string | undefined,
  nextMajor: string | number,
  nextMinor: string | number = 0,
  nextPatch: string | number = 0,
): string {
  return `>=${major}.${minor}.${patch}${preRelease ? `-${preRelease}` : ''} <${nextMajor}.${nextMinor}.${nextPatch}-0`;
}

function parseShortRange(
  range: string,
  pattern: string,
  isCaret: boolean,
): string {
  return range
    .trim()
    .split(/\s+/)
    .map((rangeVersion) =>
      rangeVersion.replace(
        parseRegex(pattern),
        (_, major, minor, patch, preRelease) => {
          if (isXVersion(major)) return '';
          if (isXVersion(minor)) {
            return boundedRange(major, 0, 0, undefined, Number(major) + 1);
          }
          const missingPatch = isXVersion(patch);
          if (missingPatch) {
            patch = 0;
            preRelease = undefined;
          }
          if (isCaret && major !== '0') {
            return boundedRange(
              major,
              minor,
              patch,
              preRelease,
              Number(major) + 1,
            );
          }
          if (isCaret && minor === '0' && !missingPatch) {
            return boundedRange(
              major,
              minor,
              patch,
              preRelease,
              major,
              minor,
              Number(patch) + 1,
            );
          }
          return boundedRange(
            major,
            minor,
            patch,
            preRelease,
            major,
            Number(minor) + 1,
          );
        },
      ),
    )
    .join(' ');
}

export function parseCarets(range: string): string {
  return parseShortRange(range, caret, true);
}

export function parseTildes(range: string): string {
  return parseShortRange(range, tilde, false);
}

export function parseXRanges(range: string): string {
  return range
    .split(/\s+/)
    .map((rangeVersion) =>
      rangeVersion
        .trim()
        .replace(
          parseRegex(xRange),
          (ret, gtlt, major, minor, patch, preRelease) => {
            const isXMajor = isXVersion(major);
            const isXMinor = isXMajor || isXVersion(minor);
            const isXPatch = isXMinor || isXVersion(patch);

            if (gtlt === '=' && isXPatch) {
              gtlt = '';
            }

            preRelease = '';

            if (isXMajor) {
              if (gtlt === '>' || gtlt === '<') {
                // nothing is allowed
                return '<0.0.0-0';
              } else {
                // nothing is forbidden
                return '*';
              }
            } else if (gtlt && isXPatch) {
              // replace X with 0
              if (isXMinor) {
                minor = 0;
              }

              patch = 0;

              if (gtlt === '>') {
                // >1 => >=2.0.0
                // >1.2 => >=1.3.0
                gtlt = '>=';

                if (isXMinor) {
                  major = Number(major) + 1;
                  minor = 0;
                  patch = 0;
                } else {
                  minor = Number(minor) + 1;
                  patch = 0;
                }
              } else if (gtlt === '<=') {
                // <=0.7.x is actually <0.8.0, since any 0.7.x should pass
                // Similarly, <=7.x is actually <8.0.0, etc.
                gtlt = '<';

                if (isXMinor) {
                  major = Number(major) + 1;
                } else {
                  minor = Number(minor) + 1;
                }
              }

              if (gtlt === '<') {
                preRelease = '-0';
              }

              return `${gtlt + major}.${minor}.${patch}${preRelease}`;
            } else if (isXMinor) {
              return boundedRange(major, 0, 0, undefined, Number(major) + 1);
            } else if (isXPatch) {
              return boundedRange(
                major,
                minor,
                0,
                undefined,
                major,
                Number(minor) + 1,
              );
            }

            return ret;
          },
        ),
    )
    .join(' ');
}

export function parseStar(range: string): string {
  return range.trim().replace(parseRegex(star), '');
}

export function parseGTE0(comparatorString: string): string {
  return comparatorString.trim().replace(parseRegex(gte0), '');
}
