/**
 * The server as `main.ts` starts it, for tests that run it as a child process
 * (step 126, testing/server-process.ts). Not a second bootstrap: it imports
 * `main.ts` itself, so what is stopped and killed is the production start-up.
 *
 * One addition: the line `SIGTERM` on stdin raises the SIGTERM handler that
 * `app.enableShutdownHooks()` installed. Windows delivers no signals to a
 * process — `kill('SIGTERM')` there terminates it like SIGKILL — so a graceful
 * stop could not be tested on the developer's machine otherwise. The handler
 * reached is the very one a real SIGTERM reaches on the Pi (Nest's
 * `process.on('SIGTERM')`); on Linux the test sends the real signal.
 */
import '../main';

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  if (chunk.split('\n').some((line) => line.trim() === 'SIGTERM')) process.emit('SIGTERM', 'SIGTERM');
});
