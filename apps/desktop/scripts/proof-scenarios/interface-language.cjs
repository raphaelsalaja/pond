/**
 * Switches Pond to 简体中文 from Settings › Preferences › Language (#1371). The window reloads in
 * Chinese on the page it was on; then Sources, the Save menu and the command menu show in Chinese.
 * Throws when the window comes back in English or on another page.
 */
const LANGUAGE = '[id="setting-general-language"]';

async function expectText(ctx, step, selector, text) {
  const found = await ctx.eval(
    `document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`,
  );
  if (!found.includes(text)) {
    throw new Error(
      `${step}: expected "${text}" in ${selector}, found "${found}"`,
    );
  }
  console.log(`interface-language: ${step} ok`);
}

async function imagesLoaded(ctx) {
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
}

exports.run = async (ctx) => {
  await ctx.navigate("/settings/general");
  await ctx.waitFor(LANGUAGE, 15_000);
  await expectText(ctx, "English to start", LANGUAGE, "Language");

  await ctx.query("settings.setPrefs", { system: { language: "zh-CN" } });
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.documentElement.lang === "zh-CN" && Boolean(document.querySelector(${JSON.stringify(LANGUAGE)}))`,
      ),
    20_000,
  );
  await ctx.wait(800);
  await expectText(
    ctx,
    "reloads in Chinese on the same page",
    LANGUAGE,
    "语言",
  );
  await ctx.shot(`01-settings-${ctx.theme}`);

  await ctx.key("Escape");
  await ctx.waitFor(() =>
    ctx.eval(`!document.querySelector(${JSON.stringify(LANGUAGE)})`),
  );
  await ctx.wait(400);
  await ctx.navigate("/sources");
  await ctx.wait(1200);
  await expectText(ctx, "Sources in Chinese", "body", "来源");
  await ctx.shot(`02-sources-${ctx.theme}`);

  await ctx.navigate("/");
  await imagesLoaded(ctx);
  await ctx.wait(500);
  const card = `[data-save-id="${ctx.seed.saves[0]}"]`;
  await ctx.waitFor(card);
  await ctx.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(card)});
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 3,
    }));
  })()`);
  await ctx.waitFor('[role="menu"]');
  await ctx.wait(600);
  await expectText(ctx, "Save menu in Chinese", '[role="menu"]', "复制");
  await ctx.shot(`03-save-menu-${ctx.theme}`);

  await ctx.key("Escape");
  await ctx.wait(400);
  await ctx.key("Mod+K");
  await ctx.waitFor('[aria-label="搜索 Pond"]');
  await ctx.wait(700);
  await ctx.shot(`04-command-menu-${ctx.theme}`);
};
