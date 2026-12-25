import { EmptyState } from "@pond/ui";
import { TagIcon } from "@pond/icons";

interface TagsProps {
  tags: { id: string; name: string; uses: number }[];
}

export function Tags({ tags }: TagsProps) {
  if (tags.length === 0) {
    return <EmptyState icon={TagIcon} title="No Tags" description="Tag a Save to find it faster." />;
  }
  return (
    <ul>
      {tags.map((tag) => (
        <li key={tag.id} aria-label={`${tag.name}, ${tag.uses} items`}>
          {tag.name}
        </li>
      ))}
    </ul>
  );
}
