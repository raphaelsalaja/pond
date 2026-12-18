import type { Predicate, PredicateValue } from "@pond/schema/filters/types";
import { Combobox } from "@pond/ui";
import { useState } from "react";
import {
  listOperators,
  listValueSchema,
  scalarValue,
} from "../predicate-helpers";
import { rankSourceChoices, sourceQueryValue } from "../source-choices";
import type { RuleChoice } from "../types";
import styles from "./styles.module.css";

interface SourceValueProps {
  rule: Predicate;
  choices: ReadonlyArray<RuleChoice>;
  onChange: (value: PredicateValue) => void;
}

/** Picks Library sources by name or domain; a value it doesn't know stays as typed. */
export function SourceValue({ rule, choices, onChange }: SourceValueProps) {
  const [query, setQuery] = useState("");
  const multiple = listOperators.has(rule.operator);
  const list = listValueSchema.safeParse(rule.value);
  const selected = multiple
    ? list.success
      ? list.data.map(String)
      : []
    : [scalarValue(rule.value)].filter(Boolean);
  const known = new Map(choices.map((choice) => [choice.value, choice]));
  const kept: Array<RuleChoice> = selected
    .filter((value) => !known.has(value))
    .map((value) => ({ value, label: value }));
  const typed = sourceQueryValue(query);
  const unknown: Array<RuleChoice> =
    typed && !known.has(typed) && !selected.includes(typed)
      ? [{ value: typed, label: typed, detail: "Not in Library" }]
      : [];
  const all = [...choices, ...kept, ...unknown];
  const byValue = new Map<string, RuleChoice>(
    all.map((choice) => [choice.value, choice]),
  );
  const shown = [
    ...rankSourceChoices([...choices, ...kept], query),
    ...unknown,
  ];
  const labelOf = (value: string) => byValue.get(value)?.label ?? value;
  return (
    <Combobox.Root
      multiple
      autoHighlight
      items={all.map((choice) => choice.value)}
      filteredItems={shown.map((choice) => choice.value)}
      value={selected}
      inputValue={query}
      itemToStringLabel={labelOf}
      onInputValueChange={setQuery}
      onValueChange={(next: Array<string>) => {
        setQuery("");
        onChange(multiple ? next : (next.at(-1) ?? ""));
      }}
    >
      <Combobox.InputGroup className={styles.field}>
        <Combobox.Chips>
          {selected.map((value) => (
            <Combobox.Chip key={value} aria-label={labelOf(value)}>
              {labelOf(value)}
              <Combobox.ChipRemove aria-label={`Remove ${labelOf(value)}`} />
            </Combobox.Chip>
          ))}
          <Combobox.ChipsInput
            aria-label="Source Value"
            data-filled={selected.length > 0 ? "" : undefined}
            placeholder={
              selected.length > 0
                ? ""
                : multiple
                  ? "Choose Sources"
                  : "Choose Source"
            }
          />
        </Combobox.Chips>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner>
          <Combobox.Popup>
            <Combobox.Empty>No sources in the Library</Combobox.Empty>
            <Combobox.List>
              {(value: string) => {
                const choice = byValue.get(value);
                return (
                  <Combobox.Item key={value} value={value}>
                    {choice?.icon}
                    <Combobox.ItemLabel>{labelOf(value)}</Combobox.ItemLabel>
                    <Combobox.ItemEnd>
                      {choice?.detail ? (
                        <Combobox.ItemMeta>{choice.detail}</Combobox.ItemMeta>
                      ) : null}
                      <Combobox.ItemIndicator />
                    </Combobox.ItemEnd>
                  </Combobox.Item>
                );
              }}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
