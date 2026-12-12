import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PersonalizationForm } from "./personalization";
import type { AgentPrefs } from "./types";

function Harness({ onSave }: { onSave: (patch: Partial<AgentPrefs>) => void }) {
  const [value, setValue] = useState({
    userProfile: "Designer",
    responseInstructions: "Brief replies",
  });
  return (
    <PersonalizationForm
      value={value}
      onSave={async (patch) => {
        onSave(patch);
        setValue({
          userProfile: patch.userProfile ?? "",
          responseInstructions: patch.responseInstructions ?? "",
        });
      }}
    />
  );
}

it("saves on blur, retains edits after a failed save, and retries", async () => {
  let rejectSave = true;
  const saved: Array<Partial<AgentPrefs>> = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <Harness
          onSave={(patch) => {
            if (rejectSave) throw new Error("Disk unavailable");
            saved.push(patch);
          }}
        />,
      ),
    );
    const profile = host.querySelector<HTMLTextAreaElement>("#agent-profile");
    if (!profile) throw new Error("Missing profile field");
    expect(host.querySelector('button[type="submit"]')).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(profile, "");
      profile.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      profile.focus();
      profile.blur();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Couldn't save",
      );
    });
    expect(saved).toEqual([]);
    expect(profile.value).toBe("");
    rejectSave = false;
    await act(async () => {
      profile.focus();
      profile.blur();
    });
    await vi.waitFor(() => {
      expect(saved).toEqual([
        { userProfile: "", responseInstructions: "Brief replies" },
      ]);
    });
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("follows outside changes until you edit, then keeps your draft", async () => {
  const saved: Array<Partial<AgentPrefs>> = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (value: Partial<AgentPrefs>) =>
    act(async () =>
      root.render(
        <PersonalizationForm
          value={value}
          onSave={async (patch) => {
            saved.push(patch);
          }}
        />,
      ),
    );
  try {
    await show({ userProfile: "Designer", responseInstructions: "Brief" });
    const profile = host.querySelector<HTMLTextAreaElement>("#agent-profile");
    if (!profile) throw new Error("Missing profile field");
    await show({ userProfile: "Engineer", responseInstructions: "Brief" });
    expect(profile.value).toBe("Engineer");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(profile, "Engineer and writer");
      profile.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await show({ userProfile: "Manager", responseInstructions: "Brief" });
    expect(profile.value).toBe("Engineer and writer");
    await act(async () => {
      profile.focus();
      profile.blur();
    });
    expect(saved).toEqual([
      { userProfile: "Engineer and writer", responseInstructions: "Brief" },
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("does not write an outside change back when it unmounts", async () => {
  const saved: Array<Partial<AgentPrefs>> = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (value: Partial<AgentPrefs>) =>
    act(async () =>
      root.render(
        <PersonalizationForm
          value={value}
          onSave={async (patch) => {
            saved.push(patch);
          }}
        />,
      ),
    );
  try {
    await show({ userProfile: "Designer", responseInstructions: "Brief" });
    await show({ userProfile: "Engineer", responseInstructions: "Long" });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
  expect(saved).toEqual([]);
});
