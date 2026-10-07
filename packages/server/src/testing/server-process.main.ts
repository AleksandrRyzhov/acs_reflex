/**
 * The server as `main.ts` starts it, for tests that run it as a child process
 * (step 126, testing/server-process.ts). Not a second bootstrap: it imports
 * `main.ts` itself, so what is stopped and killed is the production start-up.
 *
 * One addition: a line `SIGTERM` or `SIGINT` on stdin raises that signal's
 * handler, the one `installGracefulShutdown` installed. Windows delivers no
 * signals to a process — `kill('SIGTERM')` there terminates it like SIGKILL —
 * so a graceful stop could not be tested on the developer's machine otherwise.
 * The handler reached is the very one a real signal reaches on the Pi; on Linux
 * the test sends the real signal.
 */
import '../main';

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  for (const line of chunk.split('\n').map((value) => value.trim())) {
    if (line === 'SIGTERM' || line === 'SIGINT') process.emit(line, line);
  }
});
