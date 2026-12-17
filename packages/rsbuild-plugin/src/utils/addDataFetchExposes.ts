import fs from 'fs';
import path from 'path';
import { TEMP_DIR } from '@module-federation/sdk';

import type { moduleFederationPlugin } from '@module-federation/sdk';
import { DATA_FETCH_CLIENT_SUFFIX, DATA_FETCH_IDENTIFIER } from '../constant';

function extractPrimaryExposePath(
  expose: moduleFederationPlugin.ExposesObject[string],
): string | undefined {
  if (typeof expose === 'string') {
    return expose;
  }
  if (Array.isArray(expose) && typeof expose[0] === 'string') {
    return expose[0];
  }
  if (expose && typeof expose === 'object' && 'import' in expose) {
    const imp = expose.import;
    return Array.isArray(imp) ? imp[0] : imp;
  }
  return undefined;
}

const addDataFetchExpose = (
  exposes: moduleFederationPlugin.ExposesObject,
  key: string,
  filepath: string,
  suffix = '',
  eager = false,
) => {
  if (!fs.existsSync(filepath)) {
    return false;
  }

  const dataFetchKey =
    key === '.'
      ? `./${DATA_FETCH_IDENTIFIER}${suffix}`
      : `${key}.${DATA_FETCH_IDENTIFIER}${suffix}`;

  const existing = exposes[dataFetchKey];
  if (existing) {
    const existingPath = extractPrimaryExposePath(existing);
    if (
      existingPath &&
      path.resolve(process.cwd(), existingPath.split('?')[0]) ===
        path.resolve(filepath)
    ) {
      return dataFetchKey;
    }
    if (
      existing &&
      typeof existing === 'object' &&
      !Array.isArray(existing) &&
      'eager' in existing &&
      existing.eager
    ) {
      return dataFetchKey;
    }
    throw new Error(
      `data fetch key ${dataFetchKey} already exists, please modify this expose key, do not end with '${DATA_FETCH_IDENTIFIER}' or '${DATA_FETCH_CLIENT_SUFFIX}'`,
    );
  }

  exposes[dataFetchKey] = eager ? { import: filepath, eager: true } : filepath;
  return dataFetchKey;
};

const addExcludeDtsSuffix = (filepath: string) => {
  return `${filepath}?exclude-mf-dts=true`;
};

export function addDataFetchExposes(
  exposes: moduleFederationPlugin.ModuleFederationPluginOptions['exposes'],
  isServer: boolean,
) {
  if (typeof exposes !== 'object' || Array.isArray(exposes)) {
    return;
  }

  const keys = Object.keys(exposes);
  if (keys.length === 0) {
    return;
  }

  const tempDataFetch = path.resolve(process.cwd(), `node_modules/${TEMP_DIR}`);
  const content = `export const fetchData=()=>{throw new Error('should not be called')};`;
  fs.mkdirSync(tempDataFetch, { recursive: true });

  keys.forEach((key, index) => {
    if (
      key.endsWith(`.${DATA_FETCH_IDENTIFIER}`) ||
      key.endsWith(`.${DATA_FETCH_IDENTIFIER}${DATA_FETCH_CLIENT_SUFFIX}`) ||
      key === `./${DATA_FETCH_IDENTIFIER}` ||
      key === `./${DATA_FETCH_IDENTIFIER}${DATA_FETCH_CLIENT_SUFFIX}`
    ) {
      return;
    }
    const rawExpose = extractPrimaryExposePath(exposes[key]);
    if (!rawExpose) {
      return;
    }
    const cleanExpose = rawExpose.split('?')[0];
    const absPath = path.resolve(process.cwd(), cleanExpose);
    const basePath = absPath.replace(path.extname(absPath), '');
    const dataFetchPath = `${basePath}.${DATA_FETCH_IDENTIFIER}.ts`;
    const dataFetchClientPath = `${basePath}.${DATA_FETCH_IDENTIFIER}.client.ts`;
    const tempFile = path.join(tempDataFetch, `data-fetch-fallback${index}.ts`);
    fs.writeFileSync(tempFile, content);

    // Server builds must NEVER include client-only `.data.client.ts` modules.
    if (isServer) {
      addDataFetchExpose(exposes, key, dataFetchPath, '', false);
      return;
    }

    // Auto-discovered `.data(.client)` exposes stay lazy by default so existing
    // data files that import shared packages continue to build unchanged. Users
    // or frameworks opt into eager inlining via explicit `eager: true`.
    const dataFetchClientKey = addDataFetchExpose(
      exposes,
      key,
      dataFetchClientPath,
      DATA_FETCH_CLIENT_SUFFIX,
      false,
    );
    if (dataFetchClientKey) {
      const serverSiblingKey = dataFetchClientKey.replace(
        DATA_FETCH_CLIENT_SUFFIX,
        '',
      );
      if (!exposes[serverSiblingKey]) {
        exposes[serverSiblingKey] = addExcludeDtsSuffix(tempFile);
      }
      return;
    }

    const dataFetchKey = addDataFetchExpose(
      exposes,
      key,
      dataFetchPath,
      '',
      false,
    );
    if (dataFetchKey && fs.existsSync(dataFetchClientPath)) {
      const clientSiblingKey = `${dataFetchKey}${DATA_FETCH_CLIENT_SUFFIX}`;
      if (!exposes[clientSiblingKey]) {
        exposes[clientSiblingKey] = addExcludeDtsSuffix(tempFile);
      }
    }
  });
}
