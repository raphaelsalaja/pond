import type { JsonValue } from "@pond/schema/json";
import type { CaptureMedia } from "@pond/schema/raw";
import { z } from "zod";

const OptionalText = z.string().optional().catch(undefined);

const CarouselImageSchema = z.object({ url: OptionalText }).catch({});

const OptionalCarouselImageSchema =
  CarouselImageSchema.optional().catch(undefined);

const ImageMapSchema = z
  .record(z.string(), CarouselImageSchema)
  .optional()
  .catch(undefined);

const VideoListSchema = z
  .record(z.string(), z.object({ url: OptionalText }).catch({}))
  .optional()
  .catch(undefined);

export const PinterestPinVideosSchema = z
  .object({ video_list: VideoListSchema, videoList: VideoListSchema })
  .optional()
  .catch(undefined);

const CarouselSlotSchema = z
  .object({
    images: ImageMapSchema,
    images_orig: OptionalCarouselImageSchema,
    images_1200x: OptionalCarouselImageSchema,
    images_736x: OptionalCarouselImageSchema,
    images_564x: OptionalCarouselImageSchema,
    images_474x: OptionalCarouselImageSchema,
    images_236x: OptionalCarouselImageSchema,
    images_170x: OptionalCarouselImageSchema,
    videos: PinterestPinVideosSchema,
  })
  .catch({});

export const PinterestCarouselDataSchema = z
  .object({
    carousel_slots: z.array(CarouselSlotSchema).optional().catch(undefined),
    carouselSlots: z.array(CarouselSlotSchema).optional().catch(undefined),
  })
  .optional()
  .catch(undefined);

type CarouselSlot = z.infer<typeof CarouselSlotSchema>;
type CarouselData = NonNullable<z.infer<typeof PinterestCarouselDataSchema>>;

interface CarouselPin {
  carouselData?: CarouselData;
  carousel_data?: CarouselData;
}

export function carouselMediaFromValue(value: JsonValue): Array<CaptureMedia> {
  const carousel = PinterestCarouselDataSchema.parse(value);
  return carousel ? carouselMediaFromPin({ carouselData: carousel }) : [];
}

export function carouselMediaFromPin(pin: CarouselPin): Array<CaptureMedia> {
  const slots =
    [
      pin.carouselData?.carouselSlots,
      pin.carouselData?.carousel_slots,
      pin.carousel_data?.carousel_slots,
      pin.carousel_data?.carouselSlots,
    ].find((list) => list !== undefined && list.length > 0) ?? [];
  const media: Array<CaptureMedia> = [];
  for (const slot of slots) {
    const imageUrl = bestSlotImage(slot);
    const video = pickStr(
      videoListUrls(slot.videos?.video_list ?? slot.videos?.videoList),
    );
    if (video) {
      const entry: CaptureMedia = { url: video, type: "video" };
      if (imageUrl) entry.posterUrl = imageUrl;
      media.push(entry);
    } else if (imageUrl) {
      media.push({ url: imageUrl, type: "image" });
    }
  }
  return media;
}

/** Uses a slide's own original when Pinterest sends one, else its largest sized variant as served: sized variants are always JPEG while originals keep the upload's format, so an `originals/` path can't be derived from a sized URL. */
function bestSlotImage(slot: CarouselSlot): string | undefined {
  const images = slot.images ?? {};
  const candidates = [
    slot.images_orig,
    images.orig,
    images.originals,
    slot.images_1200x,
    images["1200x"],
    slot.images_736x,
    images["736x"],
    slot.images_564x,
    images["564x"],
    slot.images_474x,
    images["474x"],
    slot.images_236x,
    images["236x"],
    slot.images_170x,
    images["170x"],
    ...Object.values(images),
  ];
  for (const candidate of candidates) {
    if (candidate?.url) return candidate.url;
  }
  return undefined;
}

export function videoListUrls(
  list: Record<string, { url?: string }> | undefined,
): Array<string> {
  if (!list) {
    return [];
  }
  const preferred = pickStr(
    ["V_720P", "V_EXP7", "V_HLSV3_MOBILE"].map((key) => list[key]?.url),
  );
  if (preferred) return [preferred];
  return Object.values(list).flatMap((item) => (item.url ? [item.url] : []));
}

function pickStr(
  candidates: ReadonlyArray<string | undefined>,
): string | undefined {
  for (const candidate of candidates) {
    if (candidate && candidate.trim().length > 0) return candidate;
  }
  return undefined;
}
