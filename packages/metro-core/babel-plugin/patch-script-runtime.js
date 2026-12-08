// reuse `@babel/types` from `metro`
const metroPath = require.resolve('metro');
const babelTypesPath = require.resolve('@babel/types', { paths: [metroPath] });
const t = require(babelTypesPath);

let traverseModule;
try {
  const traversePath = require.resolve('@babel/traverse', {
    paths: [metroPath],
  });
  traverseModule = require(traversePath);
} catch {
  traverseModule = require('@babel/traverse');
}
const traverse = traverseModule.default || traverseModule;

const DEFINE_PROPERTY_HELPER_RE =
  /@babel\/runtime\/helpers\/defineProperty(?:\.js)?$/;

/**
 * Polyfill scripts are wrapped with `wrapPolyfill`, whose factory only receives
 * `global`; they have no Metro module `require`. Older Expo 53.0.0/53.0.1
 * transformer callers do not tell `babel-preset-expo` that the input is a
 * script, so Babel can inject `require("@babel/runtime/helpers/defineProperty")`.
 * Replace that injected binding with a self-contained helper for script
 * transforms. Normal modules keep the normal Babel runtime behavior.
 */
function createDefinePropertyHelper() {
  return t.functionExpression(
    null,
    [t.identifier('obj'), t.identifier('key'), t.identifier('value')],
    t.blockStatement([
      t.returnStatement(
        t.conditionalExpression(
          t.binaryExpression('in', t.identifier('key'), t.identifier('obj')),
          t.callExpression(
            t.memberExpression(
              t.identifier('Object'),
              t.identifier('defineProperty'),
            ),
            [
              t.identifier('obj'),
              t.identifier('key'),
              t.objectExpression([
                t.objectProperty(t.identifier('value'), t.identifier('value')),
                t.objectProperty(
                  t.identifier('enumerable'),
                  t.booleanLiteral(true),
                ),
                t.objectProperty(
                  t.identifier('configurable'),
                  t.booleanLiteral(true),
                ),
                t.objectProperty(
                  t.identifier('writable'),
                  t.booleanLiteral(true),
                ),
              ]),
            ],
          ),
          t.assignmentExpression(
            '=',
            t.memberExpression(
              t.identifier('obj'),
              t.identifier('key'),
              false,
              true,
            ),
            t.identifier('value'),
          ),
        ),
      ),
    ]),
  );
}

function patchScriptRuntimeAst(ast) {
  const visitors = {
    VariableDeclarator(path) {
      const declarator = path.node;
      if (
        !t.isIdentifier(declarator.id) ||
        !t.isCallExpression(declarator.init) ||
        !t.isIdentifier(declarator.init.callee, { name: 'require' }) ||
        !t.isStringLiteral(declarator.init.arguments[0]) ||
        !DEFINE_PROPERTY_HELPER_RE.test(declarator.init.arguments[0].value)
      ) {
        return;
      }
      declarator.init = createDefinePropertyHelper();
    },
  };

  if (ast?.type === 'File') {
    traverse(ast, visitors);
  } else if (ast?.type === 'Program') {
    traverse.program?.(ast, visitors.VariableDeclarator);
  }
}

module.exports = patchScriptRuntimeAst;
module.exports.patchScriptRuntimeAst = patchScriptRuntimeAst;
module.exports.default = patchScriptRuntimeAst;
