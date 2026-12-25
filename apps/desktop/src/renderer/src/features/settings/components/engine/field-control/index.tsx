import { Settings, Slider, Switch, Tooltip } from "@pond/ui";
import { clamp } from "@shared/math";
import { useId } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { RangeValue } from "@/features/settings/components/range-value";
import type {
  Binding,
  CustomItem,
  FieldItem,
  Item,
  SelectOption,
} from "@/features/settings/lib/engine-types";
import { EnumSelect } from "@/shared/components/enum-select";

const ControlValueSchema = z
  .union([z.string(), z.number(), z.boolean(), z.null()])
  .catch(null);

type ControlValue = z.infer<typeof ControlValueSchema>;

const FiniteNumberSchema = z.number().refine(Number.isFinite);

function isNumberList(
  value: number | ReadonlyArray<number>,
): value is ReadonlyArray<number> {
  return typeof value !== "number";
}

export function ItemView({ item, binding }: { item: Item; binding: Binding }) {
  const titleId = useId();
  const descriptionId = useId();
  const labelled = {
    "aria-labelledby": titleId,
    "aria-describedby":
      item.control !== "custom" && item.description ? descriptionId : undefined,
  };
  if (item.control === "custom") {
    return <CustomControl item={item} binding={binding} />;
  }

  return (
    <>
      <Settings.ItemDetails>
        <Settings.ItemTitle id={titleId}>
          {item.title}
          {item.tooltip ? (
            <Tooltip.Info
              label={item.tooltip}
              aria-label={`About ${item.title}`}
            />
          ) : null}
        </Settings.ItemTitle>
        {item.description ? (
          <Settings.ItemDescription id={descriptionId}>
            {item.description}
          </Settings.ItemDescription>
        ) : null}
      </Settings.ItemDetails>
      <Settings.ItemControl>
        <FieldControl item={item} binding={binding} labelled={labelled} />
      </Settings.ItemControl>
    </>
  );
}

function CustomControl({
  item,
  binding,
}: {
  item: CustomItem;
  binding: Binding;
}) {
  return <>{item.render(binding)}</>;
}

function FieldControl({
  item,
  binding,
  labelled,
}: {
  item: FieldItem;
  binding: Binding;
  labelled: { "aria-labelledby": string; "aria-describedby"?: string };
}): ReactNode {
  const { values } = binding;
  const patch = (delta: Parameters<Binding["patch"]>[0]) => {
    void Promise.resolve(binding.patch(delta)).then(() => item.apply?.());
  };
  const current = ControlValueSchema.parse(values[item.key]);
  const disabled = !binding.loaded || (item.disabled?.(values) ?? false);

  switch (item.control) {
    case "switch":
      return (
        <Switch.Root
          {...labelled}
          checked={Boolean(current)}
          disabled={disabled}
          onCheckedChange={(v) => {
            patch({ [item.key]: v });
          }}
        />
      );

    case "select":
      return (
        <EnumSelect<SelectOption["value"]>
          {...labelled}
          value={current}
          disabled={disabled}
          onValueChange={(next) => {
            patch({ [item.key]: next });
          }}
          options={item.options}
          placeholder={item.placeholder}
          align={item.align}
          popupWidth={item.popupWidth}
          hideIndicators={item.hideIndicators}
        />
      );

    case "range":
      return (
        <Slider.Root
          disabled={disabled}
          min={item.min}
          max={item.max}
          step={item.step}
          value={toNumber(current, item.min)}
          onValueChange={(next: number | ReadonlyArray<number>) => {
            const n = isNumberList(next) ? (next[0] ?? item.min) : next;
            patch({ [item.key]: n });
          }}
        >
          <Slider.Control>
            <Slider.Track>
              <Slider.Indicator />
              <Slider.Thumb {...labelled} />
            </Slider.Track>
          </Slider.Control>
          <RangeValue
            {...labelled}
            min={item.min}
            max={item.max}
            step={item.step}
            disabled={disabled}
            value={toNumber(current, item.min)}
            onValueChange={(next) => {
              patch({
                [item.key]: clamp(Math.round(next), item.min, item.max),
              });
            }}
          />
        </Slider.Root>
      );

    default:
      return null;
  }
}

function toNumber(value: ControlValue, fallback: number): number {
  const parsed = FiniteNumberSchema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}
