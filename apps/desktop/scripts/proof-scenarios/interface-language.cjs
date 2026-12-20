/**
 * Switches Pond to a translated language from Settings › Preferences › Language. The window reloads
 * in that language on the page it was on; then Sources, the Save menu and the command menu show in
 * the chosen language. Throws when the window comes back in English or on another page.
 *
 * Set `POND_PROOF_LOCALE=ko` to capture Korean; defaults to `zh-CN`.
 */
const LANGUAGE = '[id="setting-general-language"]';

const TARGETS = {
  "zh-CN": {
    name: "Chinese",
    languageLabel: "语言",
    sourcesLabel: "来源",
    copyLabel: "复制",
    commandMenuLabel: "搜索 Pond",
  },
  ko: {
    name: "Korean",
    languageLabel: "언어",
    sourcesLabel: "소스",
    copyLabel: "복사",
    commandMenuLabel: "Pond 검색",
  },
};

const locale = process.env.POND_PROOF_LOCALE || "zh-CN";
const target = TARGETS[locale];
if (!target) {
  throw new Error(`Unsupported POND_PROOF_LOCALE: ${locale}`);
}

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
  if ((await ctx.eval("document.documentElement.lang")) !== "en") {
    await ctx.query("settings.setPrefs", { system: { language: "en" } });
    await ctx.waitFor(
      () =>
        ctx.eval(
          `document.documentElement.lang === "en" && Boolean(document.querySelector(${JSON.stringify(LANGUAGE)}))`,
        ),
      20_000,
    );
    await ctx.wait(400);
  }
  await expectText(ctx, "English to start", LANGUAGE, "Language");

  await ctx.query("settings.setPrefs", { system: { language: locale } });
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.documentElement.lang === ${JSON.stringify(locale)} && Boolean(document.querySelector(${JSON.stringify(LANGUAGE)}))`,
      ),
    20_000,
  );
  await ctx.wait(800);
  await expectText(
    ctx,
    `reloads in ${target.name} on the same page`,
    LANGUAGE,
    target.languageLabel,
  );
  await ctx.shot(`01-settings-${ctx.theme}`);

  await ctx.key("Escape");
  await ctx.waitFor(() =>
    ctx.eval(`!document.querySelector(${JSON.stringify(LANGUAGE)})`),
  );
  await ctx.wait(400);
  await ctx.navigate("/sources");
  await ctx.wait(1200);
  await expectText(
    ctx,
    `Sources in ${target.name}`,
    "body",
    target.sourcesLabel,
  );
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
  await expectText(
    ctx,
    `Save menu in ${target.name}`,
    '[role="menu"]',
    target.copyLabel,
  );
  await ctx.shot(`03-save-menu-${ctx.theme}`);

  await ctx.key("Escape");
  await ctx.wait(400);
  await ctx.key("Mod+K");
  await ctx.waitFor(`[aria-label=${JSON.stringify(target.commandMenuLabel)}]`);
  await ctx.wait(700);
  await ctx.shot(`04-command-menu-${ctx.theme}`);
};
