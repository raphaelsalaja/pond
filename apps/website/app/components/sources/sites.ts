import {
  IconBrandArena,
  IconBrandBehance,
  IconBrandBluesky,
  IconBrandCosmos,
  IconBrandDribbble,
  IconBrandGithub,
  IconBrandLinkedIn,
  IconBrandMarked,
  IconBrandMymind,
  IconBrandSavee,
  IconBrandSubstack,
  IconBrandThreads,
  IconBrandTumblr,
  IconBrandUnsplash,
  IconBrandVimeo,
  IconInstagram,
  IconPinterest,
  IconReddit,
  IconTikTok,
  IconXTwitter,
  IconYoutube,
} from "@pond/icons/social-media";
import type { ComponentType, SVGProps } from "react";

export type Icon = ComponentType<SVGProps<SVGSVGElement>> &
  ((props: SVGProps<SVGSVGElement>) => React.ReactNode);

/** A Site Pond saves from, as its name and its brand tile. */
export interface Site {
  name: string;
  icon: Icon;
}

/** The 21 Sites, three rows of seven: the big ones first. */
export const SITES: Array<Site> = [
  { name: "X", icon: IconXTwitter },
  { name: "Instagram", icon: IconInstagram },
  { name: "Pinterest", icon: IconPinterest },
  { name: "TikTok", icon: IconTikTok },
  { name: "YouTube", icon: IconYoutube },
  { name: "Reddit", icon: IconReddit },
  { name: "Threads", icon: IconBrandThreads },
  { name: "Bluesky", icon: IconBrandBluesky },
  { name: "Tumblr", icon: IconBrandTumblr },
  { name: "Are.na", icon: IconBrandArena },
  { name: "Cosmos", icon: IconBrandCosmos },
  { name: "Savee", icon: IconBrandSavee },
  { name: "Dribbble", icon: IconBrandDribbble },
  { name: "Behance", icon: IconBrandBehance },
  { name: "Substack", icon: IconBrandSubstack },
  { name: "Vimeo", icon: IconBrandVimeo },
  { name: "Unsplash", icon: IconBrandUnsplash },
  { name: "GitHub", icon: IconBrandGithub },
  { name: "LinkedIn", icon: IconBrandLinkedIn },
  { name: "mymind", icon: IconBrandMymind },
  { name: "Marked", icon: IconBrandMarked },
];
