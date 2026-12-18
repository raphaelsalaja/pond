import { defineSection } from "@/features/settings/lib/engine-types";

export const canvasSection = defineSection("canvas", {
  title: "Canvas",
  description: "How new Canvases start. Each Canvas keeps its own settings.",
  keywords: [
    "board",
    "moodboard",
    "grid",
    "dots",
    "background",
    "aspect ratio",
    "proportions",
    "details",
    "caption",
  ],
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
    {
      title: "New Saves",
      items: [
        {
          control: "switch",
          key: "hideDetails",
          title: "Hide Details",
          description: "Shows only the image, without its title and domain.",
        },
        {
          control: "switch",
          key: "originalAspect",
          title: "Use Original Aspect Ratio",
          description: "Shapes each card like its image.",
        },
        {
          control: "switch",
          key: "lockAspect",
          title: "Lock Aspect Ratio",
          description: "Keeps each card's proportions when you resize it.",
        },
      ],
    },
  ],
});
