const icon = (path: string) => () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden>
    <path d={path} />
  </svg>
);

export const ClockIcon = icon("M8 4v4l3 2M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z");
export const CloseIcon = icon("m4 4 8 8M12 4l-8 8");
export const FolderIcon = icon("M2 4h4l2 2h6v7H2Z");
export const ImageIcon = icon("M2 3h12v10H2Zm0 8 4-4 3 3 2-2 3 3");
export const SearchIcon = icon("M7 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm3 7 3 3");
export const TagIcon = icon("M2 2h6l6 6-6 6-6-6Z");
