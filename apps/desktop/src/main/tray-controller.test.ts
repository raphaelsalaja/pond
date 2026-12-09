import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTrayController } from "./tray-controller";
import type { TraySurface } from "./tray-controller";

/** Stands in for Electron's Tray, which throws once destroyed. */
class MenuBarIcon implements TraySurface<number> {
  builds = 0;
  applied: Array<number> = [];
  destroyed = false;
  busy = false;
  buildMs = 0;

  async build(): Promise<number> {
    this.builds += 1;
    const built = this.builds;
    if (this.buildMs > 0) {
      await new Promise((resolve) => {
        setTimeout(resolve, this.buildMs);
      });
    }
    return built;
  }

  apply(built: number): boolean {
    if (this.destroyed) throw new Error("Tray is destroyed");
    this.applied.push(built);
    return this.busy;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

function setup() {
  const icons: Array<MenuBarIcon> = [];
  const warnings: Array<string> = [];
  const controller = createTrayController<"options", number>({
    create() {
      const icon = new MenuBarIcon();
      icons.push(icon);
      return icon;
    },
    warn(message, error) {
      warnings.push(`${message}: ${error.message}`);
    },
    refreshDelayMs: 150,
    busyPollMs: 1000,
  });
  return { controller, icons, warnings };
}

/** Lets queued refreshes fire and their menu builds settle. */
function settle(): Promise<void> {
  return vi.advanceTimersByTimeAsync(2000).then(() => undefined);
}

describe("createTrayController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops refreshing once the menu bar icon is off and refreshes the new icon when it is back on", async () => {
    const { controller, icons, warnings } = setup();
    await controller.show("options");
    controller.queueRefresh();
    await settle();
    const [first] = icons;
    expect(first?.applied).toEqual([1, 2]);

    await controller.setVisible(false);
    expect(controller.isVisible()).toBe(false);
    for (let i = 0; i < 5; i++) {
      controller.queueRefresh();
      await settle();
    }
    expect(first?.builds).toBe(2);

    await controller.setVisible(true);
    controller.queueRefresh();
    await settle();
    const second = icons[1];
    expect(second?.applied).toEqual([1, 2]);
    expect(first?.builds).toBe(2);
    expect(warnings).toEqual([]);
  });

  it("drops a refresh queued just before the icon is turned off", async () => {
    const { controller, icons, warnings } = setup();
    await controller.show("options");
    controller.queueRefresh();
    await controller.setVisible(false);
    await settle();
    expect(icons[0]?.builds).toBe(1);
    expect(warnings).toEqual([]);
  });

  it("keeps a menu built before the icon was turned off off the destroyed icon", async () => {
    const { controller, icons, warnings } = setup();
    await controller.show("options");
    const [icon] = icons;
    if (!icon) throw new Error("no icon");
    icon.buildMs = 100;
    controller.queueRefresh();
    await vi.advanceTimersByTimeAsync(150);
    expect(icon.builds).toBe(2);
    await controller.setVisible(false);
    await settle();
    expect(icon.applied).toEqual([1]);
    expect(warnings).toEqual([]);
  });

  it("stops polling a busy icon once it is turned off", async () => {
    const { controller, icons } = setup();
    await controller.show("options");
    const [icon] = icons;
    if (!icon) throw new Error("no icon");
    icon.busy = true;
    controller.queueRefresh();
    await settle();
    const builds = icon.builds;
    expect(builds).toBeGreaterThan(2);
    await controller.setVisible(false);
    await settle();
    expect(icon.builds).toBe(builds);
  });

  it("coalesces a burst of changes into one refresh", async () => {
    const { controller, icons } = setup();
    await controller.show("options");
    for (let i = 0; i < 20; i++) controller.queueRefresh();
    await settle();
    expect(icons[0]?.builds).toBe(2);
  });

  it("does nothing when turned on before it was ever shown", async () => {
    const { controller, icons } = setup();
    await controller.setVisible(true);
    expect(icons).toEqual([]);
    expect(controller.isVisible()).toBe(false);
  });
});
