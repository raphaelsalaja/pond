import { defineSection } from "@/features/settings/lib/engine-types";

export const canvasSection = defineSection("canvas", {
  title: "Canvas",
  description: "How new Canvases start. Each Canvas keeps its own settings.",
  keywords: ["board", "moodboard", "grid", "dots", "background"],
  groups: [
    {
      title: "New Canvases",
      items: [
        {
          control: "switch",
          key: "grid",
          title: "Show Background Grid",
          description: "Starts new Canvases with the dotted background.",
        },
      ],
    },
  ],
});
