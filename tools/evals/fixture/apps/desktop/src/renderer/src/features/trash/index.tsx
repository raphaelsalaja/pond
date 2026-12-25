import { Button } from "@pond/ui";

interface TrashProps {
  count: number;
  onEmpty: () => void;
}

export function Trash({ count, onEmpty }: TrashProps) {
  const noun = count === 1 ? "item" : "items";
  return (
    <header>
      <span>
        {count} {noun} in Trash
      </span>
      <Button onPress={onEmpty}>Empty Trash</Button>
    </header>
  );
}
