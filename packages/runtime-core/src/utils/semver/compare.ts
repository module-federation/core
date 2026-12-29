// fork from https://github.com/originjs/vite-plugin-federation/blob/v1.1.12/packages/lib/src/utils/semver/index.ts
// Copyright (c)
// vite-plugin-federation is licensed under Mulan PSL v2.
// You can use this software according to the terms and conditions of the Mulan PSL v2.
// You may obtain a copy of Mulan PSL v2 at:
//      http://license.coscl.org.cn/MulanPSL2
// THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY OR FIT FOR A PARTICULAR PURPOSE.
// See the Mulan PSL v2 for more details.

export interface CompareAtom {
  operator: string;
  version: string;
  major: string;
  minor: string;
  patch: string;
  preRelease?: string[];
}

const NUMERIC_IDENTIFIER = /^(0|[1-9]\d*)$/;

function compareAtom(
  rangeAtom: string | number,
  versionAtom: string | number,
): number {
  const rangeStr = String(rangeAtom);
  const versionStr = String(versionAtom);
  const rangeIsNum = NUMERIC_IDENTIFIER.test(rangeStr);
  const versionIsNum = NUMERIC_IDENTIFIER.test(versionStr);

  if (rangeIsNum && versionIsNum) {
    const r = Number(rangeStr);
    const v = Number(versionStr);
    if (r > v) {
      return 1;
    }
    if (r === v) {
      return 0;
    }
    return -1;
  }

  // SemVer 2.0.0 §11.4.3: numeric identifiers always have lower precedence
  // than non-numeric identifiers.
  if (rangeIsNum && !versionIsNum) {
    return -1;
  }
  if (!rangeIsNum && versionIsNum) {
    return 1;
  }

  if (rangeStr > versionStr) {
    return 1;
  }

  if (rangeStr === versionStr) {
    return 0;
  }

  return -1;
}

function comparePreRelease(
  rangeAtom: CompareAtom,
  versionAtom: CompareAtom,
): number {
  const { preRelease: rangePreRelease } = rangeAtom;
  const { preRelease: versionPreRelease } = versionAtom;

  if (rangePreRelease === undefined && Boolean(versionPreRelease)) {
    return 1;
  }

  if (Boolean(rangePreRelease) && versionPreRelease === undefined) {
    return -1;
  }

  if (rangePreRelease === undefined && versionPreRelease === undefined) {
    return 0;
  }

  for (
    let i = 0, n = Math.max(rangePreRelease!.length, versionPreRelease!.length);
    i < n;
    i++
  ) {
    const rangeElement = rangePreRelease![i];
    const versionElement = versionPreRelease![i];

    if (rangeElement === versionElement) {
      continue;
    }

    // SemVer 2.0.0 §11.4.4: a larger set of pre-release fields has higher
    // precedence than a smaller set when all preceding identifiers are equal.
    if (rangeElement === undefined) {
      return -1;
    }

    if (versionElement === undefined) {
      return 1;
    }

    return compareAtom(rangeElement, versionElement);
  }

  return 0;
}

function compareVersion(
  rangeAtom: CompareAtom,
  versionAtom: CompareAtom,
): number {
  return (
    compareAtom(rangeAtom.major, versionAtom.major) ||
    compareAtom(rangeAtom.minor, versionAtom.minor) ||
    compareAtom(rangeAtom.patch, versionAtom.patch) ||
    comparePreRelease(rangeAtom, versionAtom)
  );
}

function eq(rangeAtom: CompareAtom, versionAtom: CompareAtom): boolean {
  return rangeAtom.version === versionAtom.version;
}

export function compare(
  rangeAtom: CompareAtom,
  versionAtom: CompareAtom,
): boolean {
  switch (rangeAtom.operator) {
    case '':
    case '=':
      return eq(rangeAtom, versionAtom);
    case '>':
      return compareVersion(rangeAtom, versionAtom) < 0;
    case '>=':
      return (
        eq(rangeAtom, versionAtom) || compareVersion(rangeAtom, versionAtom) < 0
      );
    case '<':
      return compareVersion(rangeAtom, versionAtom) > 0;
    case '<=':
      return (
        eq(rangeAtom, versionAtom) || compareVersion(rangeAtom, versionAtom) > 0
      );
    case undefined: {
      // mean * or x -> all versions
      return true;
    }
    default:
      return false;
  }
}
