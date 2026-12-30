/**
 * The app refuses a read of a Library's index made from outside any Library, and logs
 * where it came from. Some callers catch the refusal, so a smoke can pass while a feature
 * behind it is broken. This watches what the process prints for that log line and turns a
 * passing exit into a failing one.
 */
const MARK = "read with no Library of its own";

/**
 * Call before the app loads. `app` is Electron's; `streams` are where the app's log is
 * printed.
 */
function failOnUnplacedReads(app, streams = [process.stdout, process.stderr]) {
  let seen = 0;
  for (const stream of streams) {
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => {
      if (String(chunk).includes(MARK)) seen += 1;
      return write(chunk, ...rest);
    };
  }
  const exit = app.exit.bind(app);
  const refuse = () => {
    console.error(
      `SMOKE_FAILED: the app made ${seen} read(s) with no Library of its own. Search this log for "${MARK}" to see where each came from.`,
    );
    exit(1);
  };
  app.exit = (code = 0) => {
    if (seen > 0 && code === 0) refuse();
    else exit(code);
  };
  const quit = app.quit.bind(app);
  app.quit = () => {
    if (seen > 0) refuse();
    else quit();
  };
}

module.exports = { failOnUnplacedReads };
