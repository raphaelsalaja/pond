/** Opens a Save's inspector, then the folder assign menu with Select Multiple, then the batch folder-picker dialog. */
exports.run = async (ctx) => {
  await ctx.navigate("/");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
  await ctx.wait(500);

  const saveId = ctx.seed.saves[0];
  await ctx.navigate(`/?save=${encodeURIComponent(saveId)}`);
  await ctx.waitFor('[aria-label="Add Folder"]', 15_000);
  await ctx.wait(800);

  await ctx.click('[aria-label="Add Folder"]');
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent === "Select Multiple")`,
    ),
  );
  await ctx.wait(700);
  await ctx.shot("menu-select-multiple", {
    crop: { selector: '[role="menu"]' },
  });

  await ctx.eval(
    `[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === "Select Multiple")?.click()`,
  );
  await ctx.waitFor('[aria-label="Add to Multiple Folders"]', 10_000);
  await ctx.wait(500);
  for (const name of ["Archive", "References"]) {
    await ctx.click(
      `[aria-label="Add to Multiple Folders"] button[aria-label="${name}"]`,
    );
    await ctx.wait(150);
  }
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("button")].some((button) => button.textContent?.includes("Add to 2 Folders"))`,
    ),
  );
  await ctx.wait(500);
  await ctx.shot("batch-dialog", {
    crop: { selector: '[aria-label="Add to Multiple Folders"]' },
  });
};
