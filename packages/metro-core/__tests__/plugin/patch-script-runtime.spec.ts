import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@rstest/core';
import { transformFromAstSync, transformSync } from '@babel/core';
import patchScriptRuntimeAst from '../../babel-plugin/patch-script-runtime';

function patch(source: string, program = false) {
  const result = transformSync(source, {
    babelrc: false,
    configFile: false,
    ast: true,
    code: false,
  });
  if (!result?.ast) throw new Error('Expected Babel AST');
  const ast = program ? result.ast.program : result.ast;
  patchScriptRuntimeAst(ast);
  return (
    transformFromAstSync(ast, source, {
      babelrc: false,
      configFile: false,
    })?.code ?? ''
  );
}

describe('patchScriptRuntimeAst', () => {
  it.each([false, true])(
    'preserves computed properties and return values (program=%s)',
    (program) => {
      const code = patch(
        `
var _defineProperty = require("@babel/runtime/helpers/defineProperty");
var value = _defineProperty({ next() { return 42; } }, Symbol.asyncIterator, function () { return this; });
if (value[Symbol.asyncIterator]() !== value || value.next() !== 42) throw Error('broken iterator');
var object = {};
if (_defineProperty(object, 'new', 1) !== object || object.new !== 1) throw Error('new property');
if (_defineProperty(object, 'new', 2) !== object || object.new !== 2) throw Error('existing property');
var proto = { set inherited(value) { throw Error('setter invoked'); } };
var child = Object.create(proto);
_defineProperty(child, 'inherited', 3);
var descriptor = Object.getOwnPropertyDescriptor(child, 'inherited');
if (descriptor.value !== 3 || !descriptor.enumerable || !descriptor.configurable || !descriptor.writable) throw Error('descriptor');
var conversions = 0;
var key = { [Symbol.toPrimitive](hint) { if (hint !== 'string') throw Error('hint'); conversions++; return Symbol.iterator; } };
_defineProperty(object, key, 4);
if (object[Symbol.iterator] !== 4 || conversions !== 1) throw Error('key conversion');
`,
        program,
      );
      expect(code).not.toContain('require(');
      expect(() => runInNewContext(code)).not.toThrow();
    },
  );

  it('leaves other helpers and locally bound require calls untouched', () => {
    const code = patch(`
const helper = require("@babel/runtime/helpers/extends");
function local(require) { var value = require("@babel/runtime/helpers/defineProperty"); return value; }
`);
    expect(code).toContain('require("@babel/runtime/helpers/extends")');
    expect(code).toContain('require("@babel/runtime/helpers/defineProperty")');
  });
});
