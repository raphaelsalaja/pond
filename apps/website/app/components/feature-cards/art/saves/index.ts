import type { StaticImageData } from "next/image";
import aCollectionOfVintageSonyWal from "./a-collection-of-vintage-sony-wal.jpg";
import aiSkill from "./ai-skill.jpg";
import androgynyFormal from "./androgyny-formal.jpg";
import artHistorySalonNovember2026 from "./art-history-salon-november-2026.jpg";
import auraleeFw26Look22 from "./auralee-fw26-look-22.jpg";
import blackWoolCoat from "./black-wool-coat.jpg";
import bmw from "./bmw.jpg";
import bomberJacket from "./bomber-jacket.jpg";
import cableOrganizer from "./cable-organizer.jpg";
import cityInFog from "./city-in-fog.jpg";
import cortado from "./cortado.jpg";
import deskAtNight from "./desk-at-night.jpg";
import deskStillLife from "./desk-still-life.jpg";
import fieldJacket from "./field-jacket.jpg";
import flowingChairModernFurnitureD from "./flowing-chair-modern-furniture-d.jpg";
import fogOverTheField from "./fog-over-the-field.jpg";
import glovesAndSunglasses from "./gloves-and-sunglasses.jpg";
import gucciFw26 from "./gucci-fw26.jpg";
import herrenOutfit from "./herren-outfit.jpg";
import ifestIdentity from "./ifest-identity.jpg";
import inspirationForInsectPhotograp from "./inspiration-for-insect-photograp.jpg";
import jamesTurrell from "./james-turrell.jpg";
import kiladalenCabin from "./kiladalen-cabin.jpg";
import leatherLoungeChair from "./leather-lounge-chair.jpg";
/** The demo Library's Saves, with their real titles, Sources, Folders, tags, dates, and images. */
import lemaireAw25Look28 from "./lemaire-aw25-look-28.jpg";
import lightStudy from "./light-study.jpg";
import longBlackCoat from "./long-black-coat.jpg";
import luxuriantLandsDigitalArtByJ from "./luxuriant-lands-digital-art-by-j.jpg";
import naturalSelection from "./natural-selection.jpg";
import pinkLakeBetweenDunes from "./pink-lake-between-dunes.jpg";
import platformAtDusk from "./platform-at-dusk.jpg";
import redTurtleneckLook36 from "./red-turtleneck-look-36.jpg";
import roadThroughTheGrassland from "./road-through-the-grassland.jpg";
import saveGt3 from "./save-gt3.jpg";
import saveR5fh84 from "./save-r5fh84.jpg";
import saveW422gw from "./save-w422gw.jpg";
import sidebar from "./sidebar.jpg";
import someMascotLogos from "./some-mascot-logos.jpg";
import specterBySterlingRubyGeometr from "./specter-by-sterling-ruby-geometr.jpg";
import stillLifeCamera from "./still-life-camera.jpg";
import studioStorage from "./studio-storage.jpg";
import theGreatRebranding from "./the-great-rebranding.jpg";
import theRearDetailOfADeTomasoP from "./the-rear-detail-of-a-de-tomaso-p.jpg";
import timelineSlider from "./timeline-slider.jpg";
import twoNewMonospaceFontsCanNow from "./two-new-monospace-fonts-can-now.jpg";
import uhOh from "./uh-oh.jpg";
import understandingSymbolismFruitsA from "./understanding-symbolism-fruits-a.jpg";
import wickerChair from "./wicker-chair.jpg";
import zweifelStudio from "./zweifel-studio.jpg";

export type SaveSource =
  | "arena"
  | "cosmos"
  | "instagram"
  | "pinterest"
  | "savee"
  | "substack"
  | "twitter";

export type SaveFolder =
  | "interiors"
  | "fashion"
  | "interfaces"
  | "places"
  | "cars"
  | "studio";

/** A tag, with the group it sits in when it has one, as the inspector shows it. */
export interface SaveTag {
  name: string;
  group: string | null;
}

export interface DemoSave {
  id: string;
  title: string;
  source: SaveSource;
  folder: SaveFolder | null;
  tags: Array<SaveTag>;
  /** As the Library grid shows it. */
  date: string;
  image: StaticImageData;
}

/** Newest first, as the Library lists them. */
export const SAVES: Array<DemoSave> = [
  {
    id: "lemaire-aw25-look-28",
    title: "Lemaire AW25, look 28",
    source: "instagram",
    folder: "fashion",
    tags: [
      { name: "menswear", group: "Clothing" },
      { name: "grey", group: "Visual" },
    ],
    date: "2026/11/26 09:28",
    image: lemaireAw25Look28,
  },
  {
    id: "leather-lounge-chair",
    title: "Leather lounge chair",
    source: "pinterest",
    folder: "interiors",
    tags: [
      { name: "chairs", group: "Spaces" },
      { name: "leather", group: "Spaces" },
    ],
    date: "2026/11/25 07:16",
    image: leatherLoungeChair,
  },
  {
    id: "ifest-identity",
    title: "iFest identity",
    source: "arena",
    folder: "studio",
    tags: [
      { name: "identity", group: "Visual" },
      { name: "billboard", group: "Visual" },
    ],
    date: "2026/11/24 16:04",
    image: ifestIdentity,
  },
  {
    id: "zweifel-studio",
    title: "Zweifel studio",
    source: "cosmos",
    folder: "interiors",
    tags: [{ name: "studio", group: "Spaces" }],
    date: "2026/11/23 13:52",
    image: zweifelStudio,
  },
  {
    id: "auralee-fw26-look-22",
    title: "Auralee FW26, look 22",
    source: "instagram",
    folder: "fashion",
    tags: [
      { name: "menswear", group: "Clothing" },
      { name: "red", group: "Visual" },
    ],
    date: "2026/11/22 22:40",
    image: auraleeFw26Look22,
  },
  {
    id: "save-gt3",
    title: "911 GT3",
    source: "twitter",
    folder: "cars",
    tags: [{ name: "porsche", group: null }],
    date: "2026/11/22 07:28",
    image: saveGt3,
  },
  {
    id: "wicker-chair",
    title: "Wicker chair",
    source: "pinterest",
    folder: "interiors",
    tags: [{ name: "chairs", group: "Spaces" }],
    date: "2026/11/21 05:16",
    image: wickerChair,
  },
  {
    id: "still-life-camera",
    title: "Still life, camera",
    source: "twitter",
    folder: "studio",
    tags: [{ name: "still life", group: "Visual" }],
    date: "2026/11/20 14:04",
    image: stillLifeCamera,
  },
  {
    id: "light-study",
    title: "Light study",
    source: "arena",
    folder: "studio",
    tags: [{ name: "light", group: "Visual" }],
    date: "2026/11/19 22:52",
    image: lightStudy,
  },
  {
    id: "kiladalen-cabin",
    title: "Kiladalen cabin",
    source: "pinterest",
    folder: "interiors",
    tags: [
      { name: "cabin", group: "Spaces" },
      { name: "wood", group: "Spaces" },
    ],
    date: "2026/11/18 20:40",
    image: kiladalenCabin,
  },
  {
    id: "natural-selection",
    title: "Natural Selection",
    source: "savee",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/11/18 05:28",
    image: naturalSelection,
  },
  {
    id: "desk-at-night",
    title: "Desk at night",
    source: "twitter",
    folder: "interiors",
    tags: [{ name: "desk", group: "Spaces" }],
    date: "2026/11/17 14:16",
    image: deskAtNight,
  },
  {
    id: "long-black-coat",
    title: "Long black coat",
    source: "savee",
    folder: "fashion",
    tags: [{ name: "outerwear", group: "Clothing" }],
    date: "2026/11/16 12:04",
    image: longBlackCoat,
  },
  {
    id: "studio-storage",
    title: "Studio storage",
    source: "cosmos",
    folder: "studio",
    tags: [{ name: "storage", group: "Spaces" }],
    date: "2026/11/15 20:52",
    image: studioStorage,
  },
  {
    id: "pink-lake-between-dunes",
    title: "Pink lake between dunes",
    source: "cosmos",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/11/14 18:40",
    image: pinkLakeBetweenDunes,
  },
  {
    id: "timeline-slider",
    title: "Timeline slider 🎢",
    source: "twitter",
    folder: "interfaces",
    tags: [{ name: "ui", group: "Visual" }],
    date: "2026/11/14 03:28",
    image: timelineSlider,
  },
  {
    id: "cable-organizer",
    title: "Cable organizer",
    source: "arena",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/11/13 12:16",
    image: cableOrganizer,
  },
  {
    id: "james-turrell",
    title: "james turrell",
    source: "pinterest",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/11/12 10:04",
    image: jamesTurrell,
  },
  {
    id: "road-through-the-grassland",
    title: "Road through the grassland",
    source: "cosmos",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/11/11 18:52",
    image: roadThroughTheGrassland,
  },
  {
    id: "art-history-salon-november-2026",
    title: "Art History Salon (November 2026)",
    source: "substack",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/11/11 03:40",
    image: artHistorySalonNovember2026,
  },
  {
    id: "some-mascot-logos",
    title: "some mascot logos",
    source: "twitter",
    folder: "interfaces",
    tags: [{ name: "ui", group: "Visual" }],
    date: "2026/11/10 01:28",
    image: someMascotLogos,
  },
  {
    id: "red-turtleneck-look-36",
    title: "Red turtleneck, look 36",
    source: "arena",
    folder: "fashion",
    tags: [{ name: "outerwear", group: "Clothing" }],
    date: "2026/11/09 10:16",
    image: redTurtleneckLook36,
  },
  {
    id: "androgyny-formal",
    title: "Androgyny formal",
    source: "pinterest",
    folder: "fashion",
    tags: [{ name: "outerwear", group: "Clothing" }],
    date: "2026/11/08 19:04",
    image: androgynyFormal,
  },
  {
    id: "gloves-and-sunglasses",
    title: "Gloves and sunglasses",
    source: "arena",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/11/07 16:52",
    image: glovesAndSunglasses,
  },
  {
    id: "specter-by-sterling-ruby-geometr",
    title: "Specter by Sterling Ruby: Geometric Sculpture in Coachella Valley",
    source: "pinterest",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/11/07 01:40",
    image: specterBySterlingRubyGeometr,
  },
  {
    id: "black-wool-coat",
    title: "Black wool coat",
    source: "instagram",
    folder: "fashion",
    tags: [{ name: "outerwear", group: "Clothing" }],
    date: "2026/11/05 23:28",
    image: blackWoolCoat,
  },
  {
    id: "understanding-symbolism-fruits-a",
    title: "Understanding Symbolism: Fruits and Vegetables",
    source: "substack",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/11/05 08:16",
    image: understandingSymbolismFruitsA,
  },
  {
    id: "sidebar",
    title: "sidebar 🌀",
    source: "twitter",
    folder: "interfaces",
    tags: [{ name: "ui", group: "Visual" }],
    date: "2026/11/04 17:04",
    image: sidebar,
  },
  {
    id: "field-jacket",
    title: "Field jacket",
    source: "arena",
    folder: "fashion",
    tags: [{ name: "menswear", group: "Clothing" }],
    date: "2026/11/03 14:52",
    image: fieldJacket,
  },
  {
    id: "flowing-chair-modern-furniture-d",
    title: "Flowing Chair - Modern Furniture Design",
    source: "pinterest",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/11/02 23:40",
    image: flowingChairModernFurnitureD,
  },
  {
    id: "city-in-fog",
    title: "City in fog",
    source: "cosmos",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/11/02 08:28",
    image: cityInFog,
  },
  {
    id: "gucci-fw26",
    title: "Gucci FW26",
    source: "arena",
    folder: "fashion",
    tags: [{ name: "outerwear", group: "Clothing" }],
    date: "2026/11/01 06:16",
    image: gucciFw26,
  },
  {
    id: "bmw",
    title: "BMW",
    source: "pinterest",
    folder: "cars",
    tags: [{ name: "classic", group: null }],
    date: "2026/10/31 15:04",
    image: bmw,
  },
  {
    id: "cortado",
    title: "Cortado",
    source: "instagram",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/10/30 23:52",
    image: cortado,
  },
  {
    id: "the-rear-detail-of-a-de-tomaso-p",
    title: "The rear detail of a De Tomaso Pantera GTS.",
    source: "cosmos",
    folder: "cars",
    tags: [{ name: "classic", group: null }],
    date: "2026/10/29 21:40",
    image: theRearDetailOfADeTomasoP,
  },
  {
    id: "the-great-rebranding",
    title: "The Great Rebranding™",
    source: "substack",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/10/29 06:28",
    image: theGreatRebranding,
  },
  {
    id: "uh-oh",
    title: "Uh oh",
    source: "twitter",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/10/28 04:16",
    image: uhOh,
  },
  {
    id: "desk-still-life",
    title: "Desk still life",
    source: "arena",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/10/27 13:04",
    image: deskStillLife,
  },
  {
    id: "two-new-monospace-fonts-can-now",
    title: "Two new monospace fonts can now be previewed on Sacred Computer",
    source: "twitter",
    folder: "interfaces",
    tags: [{ name: "ui", group: "Visual" }],
    date: "2026/10/26 21:52",
    image: twoNewMonospaceFontsCanNow,
  },
  {
    id: "herren-outfit",
    title: "Herren outfit",
    source: "pinterest",
    folder: "fashion",
    tags: [{ name: "menswear", group: "Clothing" }],
    date: "2026/10/25 19:40",
    image: herrenOutfit,
  },
  {
    id: "ai-skill",
    title: "構成図をAIにいい感じに描いてもらうSkill作りました！",
    source: "twitter",
    folder: "interfaces",
    tags: [{ name: "ui", group: "Visual" }],
    date: "2026/10/25 04:28",
    image: aiSkill,
  },
  {
    id: "bomber-jacket",
    title: "Bomber jacket",
    source: "arena",
    folder: "fashion",
    tags: [{ name: "menswear", group: "Clothing" }],
    date: "2026/10/24 13:16",
    image: bomberJacket,
  },
  {
    id: "inspiration-for-insect-photograp",
    title: "Inspiration for insect photography",
    source: "pinterest",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/10/23 11:04",
    image: inspirationForInsectPhotograp,
  },
  {
    id: "luxuriant-lands-digital-art-by-j",
    title: "Luxuriant lands. Digital art by Justin Wirtalla.",
    source: "cosmos",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/10/22 19:52",
    image: luxuriantLandsDigitalArtByJ,
  },
  {
    id: "save-w422gw",
    title: "🟦 → 🟩",
    source: "twitter",
    folder: "interfaces",
    tags: [{ name: "ui", group: "Visual" }],
    date: "2026/10/22 04:40",
    image: saveW422gw,
  },
  {
    id: "save-r5fh84",
    title: "Как выбрать идеальный диван для гостиной",
    source: "pinterest",
    folder: "interiors",
    tags: [{ name: "living room", group: "Spaces" }],
    date: "2026/10/21 02:28",
    image: saveR5fh84,
  },
  {
    id: "platform-at-dusk",
    title: "Platform at dusk",
    source: "instagram",
    folder: "fashion",
    tags: [{ name: "outerwear", group: "Clothing" }],
    date: "2026/10/20 11:16",
    image: platformAtDusk,
  },
  {
    id: "a-collection-of-vintage-sony-wal",
    title: "A collection of vintage Sony Walkman portable audio players.",
    source: "cosmos",
    folder: "studio",
    tags: [{ name: "objects", group: null }],
    date: "2026/10/19 09:04",
    image: aCollectionOfVintageSonyWal,
  },
  {
    id: "fog-over-the-field",
    title: "Fog over the field",
    source: "cosmos",
    folder: "places",
    tags: [{ name: "landscape", group: null }],
    date: "2026/10/18 17:52",
    image: fogOverTheField,
  },
];
