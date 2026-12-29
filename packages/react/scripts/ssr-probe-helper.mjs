import { PassThrough, Readable } from 'node:stream';

export function createMockBridgeInstance(factory) {
  return {
    registerPlugins() {},
    remoteHandler: {
      idToRemoteMap: {},
      getLoadedRemoteInfo(value) {
        if (value !== factory) return;
        return {
          id: 'shop/App',
          isModule: false,
          recovered: false,
          remoteMatchInfo: {
            expose: './App',
            remoteSnapshot: {
              modules: [{ modulePath: './App', render: 'bridge' }],
            },
          },
        };
      },
    },
  };
}

export async function runStreamingSSRProbe({
  React,
  renderToPipeableStream,
  BridgeSSRContext,
  createBridgeSSRController,
  Remote,
  remoteProps,
  requestUrl = 'https://host.test/inventory',
  markerId = 'host-shell',
  identifierPrefix = 'host-',
  timeoutMs = 1000,
  onFirstChunk,
}) {
  const errors = [];
  const controller = createBridgeSSRController({
    request: new Request(requestUrl),
    shellEndMarker: `<template id="${markerId}"></template>`,
    identifierPrefix,
    timeoutMs,
    onError(error) {
      errors.push(error);
    },
  });
  const input = new PassThrough();
  const output = Readable.toWeb(input).pipeThrough(
    controller.createTransformStream(),
  );
  const decoder = new TextDecoder();
  const result = (async () => {
    let html = '';
    for await (const chunk of output) {
      onFirstChunk?.();
      html += decoder.decode(chunk, { stream: true });
    }
    html += decoder.decode();
    return html;
  })();
  const render = renderToPipeableStream(
    React.createElement(
      BridgeSSRContext.Provider,
      { value: controller.context },
      React.createElement(Remote, remoteProps),
      React.createElement('template', { id: markerId }),
    ),
    {
      identifierPrefix,
      onShellReady() {
        render.pipe(input);
      },
      onError(error) {
        errors.push(error);
      },
    },
  );
  const html = await result;
  return { html, errors, bootstrap: controller.getBootstrap(), controller };
}
