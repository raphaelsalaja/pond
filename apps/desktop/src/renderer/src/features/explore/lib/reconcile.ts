import type { ExploreLayout } from "@shared/explore-layout";
import { movedCards } from "./serendipity";

/**
 * How a scene drawn from `drawn` takes a newer read of the same scope: `same` keeps the scene, since only colours can
 * have come in; `stay` rebuilds it with the camera where it is, because Saves only arrived or left; `fit` rebuilds it and
 * shows all of it, because cards moved. `baseline` is the last map whose cells were all real, when `drawn` is a placing
 * map whose arrivals still stand in a spiral: those arrivals taking their real cells isn't a move.
 */
export function reconcile(
  drawn: ExploreLayout,
  next: ExploreLayout,
  baseline: ExploreLayout = drawn,
): "same" | "stay" | "fit" {
  if (
    next.version === drawn.version &&
    next.ids.length === drawn.ids.length &&
    next.ids.every((id, i) => id === drawn.ids[i]) &&
    movedCards(drawn, next) === 0
  )
    return "same";
  if (next.version !== baseline.version) return "fit";
  return movedCards(baseline, next) > 0 ? "fit" : "stay";
}

/** Whether a quick answer is provisional, so the opening asks again without `quick` and corrects what it drew. */
export function provisional(layout: ExploreLayout): boolean {
  return layout.arranging || layout.placing;
}
