import { describeSourceIdentity } from "@/features/sources";
import type { FilterOption } from "./options";

export function sourceOptions(
  values: ReadonlyArray<string>,
): Array<FilterOption> {
  return values.map((value) => {
    const { label, icon } = describeSourceIdentity(value);
    return {
      label,
      predicate: { field: "source", operator: "eq", value },
      icon,
    };
  });
}
