import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import {
  DETACHED_PROCESS_GROUP,
  isExpectedServeExit,
  runGuardedCommand,
  shutdownServe,
  spawnWithPromise,
} from './e2e-process-utils.mjs';

async function startServe(t, signalExitCode = 1, exitSignal = 'SIGINT') {
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
        process.on('SIGINT', () => {});
        process.on('${exitSignal}', () => process.exit(${signalExitCode}));
        process.on('message', () => process.exit(1));
        setInterval(() => {}, 1000);
        process.send('ready');
      `,
    ],
    { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
  );
  child[DETACHED_PROCESS_GROUP] = true;
  const exited = new Promise((resolve, reject) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
    child.once('error', reject);
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(-child.pid, 'SIGKILL');
    }
    await exited;
  });
  await once(child, 'message');
  return { child, exited };
}

test('accepts a wrapper exit 1 only after its own shutdown signal', async (t) => {
  const { child, exited } = await startServe(t);
  let shutdownSignal;
  const info = await shutdownServe(child, exited, {
    onSignal: (signal) => {
      shutdownSignal = signal;
    },
  });

  assert.deepEqual(info, { code: 1, signal: null });
  assert.equal(shutdownSignal, 'SIGINT');
  assert.equal(isExpectedServeExit(info), false);
  assert.equal(isExpectedServeExit(info, { shutdownSignal }), true);
});

test(
  'records SIGTERM escalation before accepting a wrapper exit 1',
  { timeout: 15000 },
  async (t) => {
    const { child, exited } = await startServe(t, 1, 'SIGTERM');
    const signals = [];
    const info = await shutdownServe(child, exited, {
      onSignal: (signal) => signals.push(signal),
    });

    assert.deepEqual(signals, ['SIGINT', 'SIGTERM']);
    assert.deepEqual(info, { code: 1, signal: null });
    assert.equal(
      isExpectedServeExit(info, { shutdownSignal: signals.at(-1) }),
      true,
    );
  },
);

test('keeps a serve exit 1 before cleanup unexpected', async (t) => {
  const { child, exited } = await startServe(t);
  child.send('crash');
  await exited;
  let shutdownSignal;
  const info = await shutdownServe(child, exited, {
    onSignal: (signal) => {
      shutdownSignal = signal;
    },
  });

  assert.equal(shutdownSignal, undefined);
  assert.equal(isExpectedServeExit(info, { shutdownSignal }), false);
});

test('does not accept other failures after a shutdown signal', async (t) => {
  const { child, exited } = await startServe(t, 2);
  let shutdownSignal;
  const info = await shutdownServe(child, exited, {
    onSignal: (signal) => {
      shutdownSignal = signal;
    },
  });

  assert.equal(shutdownSignal, 'SIGINT');
  assert.equal(isExpectedServeExit(info, { shutdownSignal }), false);
});

for (const missingProcess of ['false', 'ESRCH']) {
  test(`does not claim shutdown when signaling returns ${missingProcess}`, async () => {
    const proc = {
      exitCode: null,
      signalCode: null,
      kill() {
        if (missingProcess === 'ESRCH') {
          throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
        }
        return false;
      },
    };
    let shutdownSignal;
    const info = await shutdownServe(
      proc,
      Promise.resolve({ code: 1, signal: null }),
      { onSignal: (signal) => (shutdownSignal = signal) },
    );

    assert.equal(shutdownSignal, undefined);
    assert.equal(isExpectedServeExit(info, { shutdownSignal }), false);
  });
}

test('propagates a shutdown signal error', async () => {
  const failure = Object.assign(new Error('Permission denied'), {
    code: 'EPERM',
  });
  const proc = {
    exitCode: null,
    signalCode: null,
    kill() {
      throw failure;
    },
  };
  let notified = false;
  await assert.rejects(
    shutdownServe(proc, new Promise(() => {}), {
      onSignal: () => {
        notified = true;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(notified, false);
});

test('fails a guarded command when the serve process exits early', async (t) => {
  const { child, exited } = await startServe(t);
  const command = spawnWithPromise(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    { stdio: 'ignore' },
  );
  t.after(async () => {
    if (command.child.exitCode === null && command.child.signalCode === null) {
      command.child.kill('SIGKILL');
    }
    await command.promise.catch(() => {});
  });
  const guarded = runGuardedCommand('running tests', exited, () => command);
  child.send('crash');

  await assert.rejects(
    guarded,
    /Serve process exited while running tests: code 1/,
  );
  await assert.rejects(command.promise);
  assert.equal(command.child.signalCode, 'SIGINT');
});

test('preserves a test command failure through an expected wrapper shutdown', async (t) => {
  const { child, exited } = await startServe(t);
  let shutdownRequested = false;
  let shutdownSignal;
  let info;

  await assert.rejects(async () => {
    try {
      await runGuardedCommand(
        'running tests',
        exited,
        () =>
          spawnWithPromise(process.execPath, ['-e', 'process.exit(7)'], {
            stdio: 'ignore',
          }),
        () => shutdownRequested,
      );
    } finally {
      shutdownRequested = true;
      info = await shutdownServe(child, exited, {
        onSignal: (signal) => {
          shutdownSignal = signal;
        },
      });
    }
  }, /exited with code 7/);

  assert.equal(isExpectedServeExit(info, { shutdownSignal }), true);
});

test('preserves existing exit classification without the opt-in', () => {
  for (const code of [0, 130, 137, 143]) {
    assert.equal(isExpectedServeExit({ code, signal: null }), true);
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGKILL']) {
    assert.equal(isExpectedServeExit({ code: null, signal }), true);
  }
  for (const info of [
    undefined,
    { code: 1 },
    { code: 2 },
    { signal: 'SIGABRT' },
  ]) {
    assert.equal(isExpectedServeExit(info), false);
  }
  assert.equal(
    isExpectedServeExit({ code: 1 }, { shutdownSignal: 'SIGABRT' }),
    false,
  );
});
