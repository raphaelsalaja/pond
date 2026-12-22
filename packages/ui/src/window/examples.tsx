import { useState } from "react";
import { Window } from ".";
import { Button } from "../button";
import { cssVars } from "../css-vars";
import type { ComponentDocs } from "../shared/docs";

function PanesExample() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [sidebar, setSidebar] = useState(200);
  const [details, setDetails] = useState(220);
  return (
    <Window.Root
      leftOpen={sidebarOpen}
      rightOpen={detailsOpen}
      style={{
        ...cssVars({
          "--window-left-track": `${sidebar}px`,
          "--window-right-track": `${details}px`,
        }),
        height: 240,
      }}
    >
      <Window.Toolbar>
        <Window.Leading>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            Sidebar
          </Button>
        </Window.Leading>
        <Window.Bar>Location</Window.Bar>
        <Window.Trailing>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDetailsOpen((open) => !open)}
          >
            Details
          </Button>
        </Window.Trailing>
      </Window.Toolbar>
      <Window.Panes>
        <Window.Left
          aria-label="Sidebar"
          minWidth={160}
          maxWidth={320}
          width={sidebar}
          onResize={setSidebar}
          onCollapse={() => setSidebarOpen(false)}
        >
          <Window.Body>Folders</Window.Body>
        </Window.Left>
        <Window.Center>
          <Window.Header>Page controls</Window.Header>
          <Window.Body>Content</Window.Body>
        </Window.Center>
        <Window.Right
          aria-label="Details"
          minWidth={180}
          maxWidth={320}
          width={details}
          resizeLabel="Resize Details"
          onResize={setDetails}
          onCollapse={() => setDetailsOpen(false)}
        >
          <Window.Body>Details</Window.Body>
        </Window.Right>
      </Window.Panes>
    </Window.Root>
  );
}

export const docs: ComponentDocs = {
  slug: "window",
  name: "Window",
  tier: "navigation",
  summary:
    "The app frame: a sidebar, the main content and a details column, each split into a bar, a header and a body that line up across the window. Opening a column pushes the content aside. Drag or use the keyboard on a column edge to resize it.",
  parts: [
    {
      name: "Root",
      description:
        "The grid. `leftOpen` and `rightOpen` control the columns, `--window-left-track` and `--window-right-track` set their widths, `--window-zoom-compensation` takes the inverse of the page zoom so those widths hold on screen, and `instant` skips the animation for one change.",
    },
    {
      name: "Toolbar",
      description:
        "The top row. Holds Leading, Bar and Trailing in cells that line up with the panes below.",
    },
    {
      name: "Leading",
      description:
        "Controls over the sidebar. Spans it when it's open and keeps its own width when it closes.",
    },
    {
      name: "Trailing",
      description: "Controls over the details column. Spans it when it's open.",
    },
    {
      name: "Rail",
      description:
        "Fixed chrome before the panes, like a section rail. Stays put when the sidebar closes.",
    },
    {
      name: "Panes",
      description:
        'The one container for Left, Center and Right. Clips all three, and with `surface="island"` it\'s rounded and inset from the window edges.',
    },
    {
      name: "Left",
      description:
        "The sidebar column. Takes `minWidth`, `maxWidth`, `width` or `defaultWidth`, `onResize` and `onCollapse`.",
    },
    {
      name: "Center",
      description: "The main content. Takes focus when a column collapses.",
    },
    {
      name: "Right",
      description:
        "The details column. Same sizing props as Left. Name its edge with `resizeLabel`.",
    },
    {
      name: "Bar",
      description:
        "The Toolbar cell over Center, between Leading and Trailing. Drags the window.",
    },
    {
      name: "Header",
      description:
        "The top row of a column, `--window-header-height` tall in every column. Collapses when it has no content.",
    },
    { name: "Body", description: "The rest of the column." },
    {
      name: "Handle",
      description:
        "The resizable edge Left and Right use, for a pane the page lays out itself. Point `controls` at the pane and name the custom property for its width with `track`, which the handle writes on that pane.",
    },
  ],
  keyboard: [
    {
      keys: "ArrowLeft / ArrowRight",
      action: "Moves the focused column edge by 10 pixels",
    },
    {
      keys: "Shift + ArrowLeft / ArrowRight",
      action: "Moves the edge by 40 pixels",
    },
    { keys: "Home", action: "Shrinks the column to its minimum width" },
    { keys: "End", action: "Grows the column to its maximum width" },
    {
      keys: "Enter",
      action: "Collapses the column and moves focus to the content",
    },
  ],
  accessibility: [
    "Each column edge is a focusable `separator` with `aria-orientation`, `aria-controls` pointing at its column, and the width in `aria-valuenow`.",
    "The edge is named with `resizeLabel`, or Resize Sidebar and Resize Panel by default.",
    "A closed column is `inert` and hidden from screen readers.",
  ],
  examples: [{ name: "Panes", render: () => <PanesExample /> }],
};
