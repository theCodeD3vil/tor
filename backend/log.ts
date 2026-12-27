// Short text logs in the app's logs folder: a menubar app has no console anyone reads.
const MAX_LINES = 200; // capped, so a log cannot grow without end
let writing: Promise<void> = Promise.resolve();

/** add a dated line; the oldest lines go once the log is full */
export function appendLog(path: string, message: string): Promise<void> {
  const line = message.replace(/[\r\n]+/g, " ").slice(0, 500);
  const dated = `${new Date().toISOString()} ${line}`;
  // one write at a time: overlapping read-modify-writes drop lines
  writing = writing.then(async () => {
    try {
      const old = await tjs.readFile(path).then(
        (bytes) => new TextDecoder().decode(bytes),
        () => "", // no log yet
      );
      const lines = [...old.split("\n").filter(Boolean), dated].slice(-MAX_LINES);
      await tjs.writeFile(path, `${lines.join("\n")}\n`);
    } catch {
      // the log is a courtesy: never let it break the app
    }
  });
  return writing;
}
