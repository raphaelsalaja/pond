import type { ComponentType } from "react";

interface EmptyStateProps {
  icon: ComponentType;
  title: string;
  description: string;
}

export function EmptyState({ icon: Icon, title, description }: EmptyStateProps) {
  return (
    <div className="pond-empty-state">
      <Icon />
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}
