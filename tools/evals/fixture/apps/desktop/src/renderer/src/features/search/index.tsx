import { SearchIcon } from "@pond/icons";
import styles from "./styles.module.css";

interface SearchProps {
  query: string;
  onChange: (query: string) => void;
}

export function Search({ query, onChange }: SearchProps) {
  return (
    <label className={styles.field}>
      <SearchIcon />
      <input value={query} placeholder="Search" onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}
