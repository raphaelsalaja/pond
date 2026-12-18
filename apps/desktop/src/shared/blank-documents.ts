import { messages } from "./i18n";

/** Labels read the catalog when a menu asks, so the main process builds the tray in the current language. */
const t = messages("libraryMenus");

export const BLANK_DOCUMENT_KINDS = [
  "photoshop",
  "illustrator",
  "xd",
  "word",
  "powerpoint",
  "excel",
  "keynote",
  "pages",
  "numbers",
] as const;

export type BlankDocumentKind = (typeof BLANK_DOCUMENT_KINDS)[number];

export type BlankDocumentIcons = Partial<Record<BlankDocumentKind, string>>;

export interface BlankDocumentDef {
  kind: BlankDocumentKind;
  readonly label: string;
  extension: string;
  filename: string;
  matchApp: (name: string) => boolean;
}

export const BLANK_DOCUMENTS: ReadonlyArray<BlankDocumentDef> = [
  {
    kind: "photoshop",
    get label() {
      return t("newPhotoshopDocumentLabel");
    },
    extension: "psd",
    filename: "Untitled.psd",
    matchApp: (name) =>
      name.startsWith("Adobe Photoshop") && name.endsWith(".app"),
  },
  {
    kind: "illustrator",
    get label() {
      return t("newIllustratorDocumentLabel");
    },
    extension: "ai",
    filename: "Untitled.ai",
    matchApp: (name) =>
      name.startsWith("Adobe Illustrator") && name.endsWith(".app"),
  },
  {
    kind: "xd",
    get label() {
      return t("newXdDocumentLabel");
    },
    extension: "xd",
    filename: "Untitled.xd",
    matchApp: (name) => name === "Adobe XD.app",
  },
  {
    kind: "word",
    get label() {
      return t("newWordDocumentLabel");
    },
    extension: "docx",
    filename: "Untitled.docx",
    matchApp: (name) => name === "Microsoft Word.app",
  },
  {
    kind: "powerpoint",
    get label() {
      return t("newPowerPointDocumentLabel");
    },
    extension: "pptx",
    filename: "Untitled.pptx",
    matchApp: (name) => name === "Microsoft PowerPoint.app",
  },
  {
    kind: "excel",
    get label() {
      return t("newExcelDocumentLabel");
    },
    extension: "xlsx",
    filename: "Untitled.xlsx",
    matchApp: (name) => name === "Microsoft Excel.app",
  },
  {
    kind: "keynote",
    get label() {
      return t("newKeynoteDocumentLabel");
    },
    extension: "key",
    filename: "Untitled.key",
    matchApp: (name) => name === "Keynote.app",
  },
  {
    kind: "pages",
    get label() {
      return t("newPagesDocumentLabel");
    },
    extension: "pages",
    filename: "Untitled.pages",
    matchApp: (name) => name === "Pages.app",
  },
  {
    kind: "numbers",
    get label() {
      return t("newNumbersDocumentLabel");
    },
    extension: "numbers",
    filename: "Untitled.numbers",
    matchApp: (name) => name === "Numbers.app",
  },
];

export function isBlankDocumentKind(value: string): value is BlankDocumentKind {
  return BLANK_DOCUMENT_KINDS.some((kind) => kind === value);
}

export function blankDocumentDef(
  kind: BlankDocumentKind,
): BlankDocumentDef | undefined {
  return BLANK_DOCUMENTS.find((item) => item.kind === kind);
}
