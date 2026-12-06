export interface OpenFilesPayload {
  importPaths: Array<string>;
  open?: {
    id: string;
    existingDuplicate?: boolean;
  };
  failedMarkdown?: number;
}
