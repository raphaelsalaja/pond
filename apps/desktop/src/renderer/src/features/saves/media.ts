/** Media derivation without Save UI, for enrichers, the Agent pane and Explore. */

export { saveDuration } from "./lib/duration";
export {
  buildOriginalMediaUnits,
  cardThumbnailUrl,
  deriveTypeKind,
  type MediaUnit,
  pickCardUnit,
  pickPrimaryFile,
  pickPrimaryUnit,
} from "./lib/media/units";
export {
  buildPondUrl,
  pickSourceIconUrl,
  previewThumbUrlFor,
  thumbUrlFor,
} from "./lib/media/url";
export { shouldBlurSensitiveThumbnail } from "./lib/sensitive-content";
export {
  aspectFor,
  clampRatio,
  layoutAspectFor,
  useAspectVersion,
} from "./state/aspect";
