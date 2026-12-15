/** Zooms out to the next Library in each phase of a switch, then switches between two real Libraries and back. */
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

/** A full-bleed square, which is how Customize Library stores a logo. */
async function logo() {
  const png = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ec4fb0"/><path transform="translate(58 58) scale(0.676)" fill="#fff" fill-rule="evenodd" d="M120.711 14.6446C140.237 -4.88145 171.895 -4.88142 191.421 14.6446C210.947 34.1707 210.947 65.8283 191.421 85.3545L177.279 99.4967C175.326 101.449 175.326 104.615 177.279 106.568L191.421 120.71C210.947 140.236 210.947 171.895 191.421 191.421C171.895 210.947 140.237 210.947 120.711 191.421L106.568 177.278C104.615 175.325 101.449 175.325 99.4967 177.278L85.3555 191.421C65.8293 210.947 34.1708 210.947 14.6446 191.421C-4.88146 171.895 -4.88159 140.236 14.6446 120.71L28.7868 106.568C30.7394 104.615 30.7394 101.449 28.7868 99.4967L14.6446 85.3545C-4.88125 65.8283 -4.88141 34.1707 14.6446 14.6446C34.1707 -4.88153 65.8293 -4.88151 85.3555 14.6446L99.4969 28.786C101.449 30.7385 104.615 30.7386 106.568 28.7862L120.711 14.6446ZM72.2891 53C61.2434 53.0001 52.2891 61.9544 52.2891 73V133C52.2893 144.046 61.2436 153 72.2891 153H132.289C143.335 153 152.289 144.046 152.289 133V73C152.289 61.9543 143.335 53 132.289 53H72.2891Z"/></svg>',
    ),
  )
    .png()
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** True once the open Library fills the window again and takes input. */
const AT_REST = `(() => {
  const root = document.getElementById("root");
  return !document.querySelector("[data-library-switch], #boot")
    && !root.inert && !root.style.transform
    && !("libraryZoom" in document.documentElement.dataset);
})()`;

exports.run = async (ctx) => {
  const page = (code) =>
    ctx.windowFor().webContents.executeJavaScript(code, true);
  const atRest = (ms = 10_000) => ctx.waitFor(() => page(AT_REST), ms);
  const show = async (event) => {
    ctx.windowFor().webContents.send("pond:library-switch", event);
    await ctx.waitFor("#library-switch-title");
    await ctx.wait(900);
  };
  const library = { name: "Personal", icon: await logo() };
  const opening = { phase: "opening", library, waiting: null };

  await ctx.navigate("/");
  await ctx.wait(1500);
  await show(opening);
  await ctx.shot("01-opening");
  await show({ ...opening, waiting: "transfer" });
  await ctx.shot("02-waiting");
  await show({ phase: "downloading", library, downloaded: 412, total: 1280 });
  await ctx.shot("03-downloading");
  await ctx.click("[data-library-switch] button");
  await atRest();

  await show({
    phase: "failed",
    library,
    error: "That library was made by a newer version of Pond.",
  });
  await ctx.shot("04-failed");
  await ctx.key("Escape");
  await atRest();

  const first = (await ctx.query("library.info", {})).path;
  const folder = path.join(path.dirname(first), "second");
  mkdirSync(folder, { recursive: true });
  const run = (name, params) =>
    void page(
      `window.pond.query(${JSON.stringify(name)}, ${JSON.stringify(params)})`,
    ).catch((/** @type {unknown} */ cause) =>
      console.log(`The reload ended ${name} early: ${String(cause)}`),
    );
  await ctx.record("05-switch", async () => {
    await ctx.wait(500);
    run("library.createAt", { path: folder, name: "Personal" });
    await ctx.wait(2800);
    run("library.switchTo", { path: first });
    await ctx.wait(2800);
  });
  await atRest();
  await ctx.shot("06-switched-back");
};
