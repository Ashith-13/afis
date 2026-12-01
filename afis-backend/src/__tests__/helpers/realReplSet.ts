import { fork, ChildProcess } from 'child_process';
import path from 'path';

/**
 * Starts a throwaway single-node replica set in a child process.
 *
 * MongoMemoryReplSet cannot be created inside Jest's sandbox (its bundled driver
 * fails the server handshake there), so it runs out of process via
 * scripts/local-mongo.js and is stopped over IPC, which also stops mongod.
 */
export async function startRealReplSet(): Promise<{ uri: string; stop: () => Promise<void> }> {
  const port = 30000 + Math.floor(Math.random() * 10000);
  const child: ChildProcess = fork(path.resolve(__dirname, '..', '..', '..', 'scripts', 'local-mongo.js'), [], {
    env: { ...process.env, LOCAL_MONGO_PORT: String(port), LOCAL_MONGO_EPHEMERAL: '1' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });

  const uri = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Replica set did not start within 90s')), 90_000);
    child.once('message', (msg: any) => {
      clearTimeout(timer);
      if (msg?.ready) resolve(msg.uri);
      else reject(new Error(`Replica set failed to start: ${msg?.error}`));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Replica set process exited early with code ${code}`));
    });
  });

  return {
    uri,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.send('stop');
        setTimeout(() => { child.kill(); resolve(); }, 15_000).unref();
      }),
  };
}
