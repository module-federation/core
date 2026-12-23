// Reuse the Babel installation that Metro transforms with.
const babelPath = require.resolve('@babel/core', {
  paths: [require.resolve('metro')],
});
const babel = require(babelPath);

const DEFINE_PROPERTY_HELPER_RE =
  /^@babel\/runtime\/helpers\/defineProperty(?:\.js)?$/;

/**
 * A Metro polyfill script runs before the module system, so it has no
 * `require`. The transformer of Expo 53.0.0 and 53.0.1 still adds a `require`
 * of this helper, because its Babel caller lacks `metroSourceType`. This
 * replaces the `require` with Babel's inline helper. Babel adds the helpers
 * that it depends on and its property-key conversion, so there is no second
 * implementation to maintain.
 */
function patchScriptRuntimeAst(ast) {
  babel.transformFromAstSync(ast, undefined, {
    babelrc: false,
    configFile: false,
    cloneInputAst: false,
    ast: true,
    code: false,
    plugins: [
      ({ types: t }) => ({
        visitor: {
          VariableDeclarator(path) {
            const init = path.node.init;
            if (
              !t.isIdentifier(path.node.id) ||
              !t.isCallExpression(init) ||
              !t.isIdentifier(init.callee, { name: 'require' }) ||
              init.arguments.length !== 1 ||
              !t.isStringLiteral(init.arguments[0]) ||
              !DEFINE_PROPERTY_HELPER_RE.test(init.arguments[0].value) ||
              path.scope.hasBinding('require')
            ) {
              return;
            }
            path
              .get('init')
              .replaceWith(path.hub.file.addHelper('defineProperty'));
          },
        },
      }),
    ],
  });
}

// Metro hashes the generated transformer, not modules it requires. Include this
// patch and Babel's helper version so upgrading either invalidates old scripts.
const cacheKey = require('node:crypto')
  .createHash('sha256')
  .update(require('node:fs').readFileSync(__filename))
  .update(babel.version)
  .update(
    require(
      require.resolve('@babel/helpers/package.json', { paths: [babelPath] }),
    ).version,
  )
  .digest('hex');

module.exports = patchScriptRuntimeAst;
module.exports.getCacheKey = () => cacheKey;
