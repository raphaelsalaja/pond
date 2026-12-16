import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Settings } from ".";

it.each([
  "Let connected apps save links, organize saves and move them to the Trash.",
  "/Library/Collections/DesignReferencesAndIllustrations.pond",
])(
  "keeps the full description beside its control in a narrow row: %s",
  async (copy) => {
    const screen = await render(
      <div style={{ width: 340 }}>
        <Settings.Page>
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemDescription>{copy}</Settings.ItemDescription>
            </Settings.ItemDetails>
            <Settings.ItemControl>
              <button type="button">Open</button>
            </Settings.ItemControl>
          </Settings.Item>
        </Settings.Page>
      </div>,
    );

    const description = screen.getByText(copy).element();
    const control = screen.getByRole("button").element();
    expect(description.scrollWidth).toBeLessThanOrEqual(
      description.clientWidth,
    );
    expect(description.scrollHeight).toBeLessThanOrEqual(
      description.clientHeight,
    );
    expect(description.getBoundingClientRect().right).toBeLessThan(
      control.getBoundingClientRect().left,
    );
  },
);
