import type { ComponentType } from "react";

interface IconButtonProps {
  icon: ComponentType;
  label: string;
  onPress: () => void;
}

export function IconButton({ icon: Icon, label, onPress }: IconButtonProps) {
  return (
    <button type="button" className="pond-icon-button" aria-label={label} onClick={onPress}>
      <Icon />
    </button>
  );
}
