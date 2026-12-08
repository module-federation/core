import { describe, expect, it } from '@rstest/core';
import { transformFromAstSync, transformSync } from '@babel/core';
import patchScriptRuntimeAst from '../../babel-plugin/patch-script-runtime';

describe('patchScriptRuntimeAst', () => {
  it('replaces the injected defineProperty runtime require in a script', () => {
    const source = `
var _defineProperty = require("@babel/runtime/helpers/defineProperty");
var value = _defineProperty({ next() {} }, Symbol.iterator, function () { return this; });
`;
    const result = transformSync(source, {
      babelrc: false,
      configFile: false,
      filename: 'expo-virtual-streams.js',
      ast: true,
      code: false,
    });
    if (!result?.ast) throw new Error('Expected Babel AST');

    patchScriptRuntimeAst(result.ast);
    const code =
      transformFromAstSync(result.ast, source, {
        babelrc: false,
        configFile: false,
        filename: 'expo-virtual-streams.js',
      })?.code ?? '';

    expect(code).not.toContain(
      'require("@babel/runtime/helpers/defineProperty")',
    );
    expect(code).toContain('var _defineProperty = function (obj, key, value)');
    expect(code).toContain('Object.defineProperty(obj, key');
  });

  it('leaves ordinary module runtime requires untouched', () => {
    const source = `const helper = require("@babel/runtime/helpers/extends");`;
    const result = transformSync(source, {
      babelrc: false,
      configFile: false,
      filename: 'module.js',
      ast: true,
      code: false,
    });
    if (!result?.ast) throw new Error('Expected Babel AST');

    patchScriptRuntimeAst(result.ast);
    const code =
      transformFromAstSync(result.ast, source, {
        babelrc: false,
        configFile: false,
        filename: 'module.js',
      })?.code ?? '';

    expect(code).toContain('require("@babel/runtime/helpers/extends")');
  });
});
