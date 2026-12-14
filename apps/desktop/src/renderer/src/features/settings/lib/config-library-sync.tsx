import {
  defineCustomSection,
  group,
} from "@/features/settings/lib/engine-types";

export const librarySyncSection = defineCustomSection({
  title: "Sync",
  description:
    "Keep this Library the same on your computers through a storage bucket you own.",
  keywords: [
    "sync",
    "bucket",
    "s3",
    "r2",
    "cloudflare",
    "backblaze",
    "b2",
    "minio",
    "encryption",
    "recovery code",
    "password",
    "computers",
    "devices",
  ],
  groups: [
    group.plain({
      items: [
        {
          control: "custom",
          key: "bucket",
          title: "Bucket",
          keywords: ["endpoint", "access key", "secret", "pause", "stop"],
          render: () => null,
        },
      ],
    }),
  ],
});
