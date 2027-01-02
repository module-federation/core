import { expect, it, rs } from '@rstest/core';
import WebSocket from 'isomorphic-ws';
import { ModuleFederationDevServer } from './DevServer';

it.each([
  WebSocket.CONNECTING,
  WebSocket.OPEN,
  WebSocket.CLOSING,
  WebSocket.CLOSED,
])('shuts down the publisher in socket state %i', (readyState) => {
  const socket = { readyState, send: rs.fn(), on: rs.fn(), close: rs.fn() };
  const server = Object.create(ModuleFederationDevServer.prototype);
  server._publishWebSocket = socket;
  const exit = rs.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process exit');
  });
  try {
    expect(() => server.exit()).toThrow('process exit');
    expect(socket.send).toHaveBeenCalledTimes(
      readyState === WebSocket.OPEN ? 1 : 0,
    );
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  } finally {
    exit.mockRestore();
  }
});
