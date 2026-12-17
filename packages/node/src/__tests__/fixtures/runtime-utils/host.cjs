const { init } = require('@module-federation/runtime');
const { getInstance } = require('@module-federation/runtime/instance');
const { performReload } = require('@module-federation/node/utils');

const host = init({ name: 'host', remotes: [] });
if (getInstance() !== host) throw Error('Missing host');
performReload(true).then(() => console.log(JSON.stringify(getInstance())));
