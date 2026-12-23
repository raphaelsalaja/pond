import type { JsonObject } from "@pond/schema/json";

/** Written by hand from the field names yt-dlp and gallery-dl read, not recorded from an account. */
export const IMAGE = "https://scontent.xx.fbcdn.net/v/poster.jpg?oe=1";

const AUTHOR = "100001";

function storyId(id: string): string {
  return btoa(`S:_I${AUTHOR}:${id}:${id}`);
}

export function savedPost(id: string): JsonObject {
  return {
    savable: {
      __typename: "Story",
      id: storyId(id),
      savable_permalink: `https://www.facebook.com/studio/posts/pfbid0${id}x?__tn__=R`,
      savable_title: { text: `Poster ${id}` },
      savable_description: { text: `Poster ${id}\nPrinted in two colors.` },
      savable_image: { uri: IMAGE },
      savable_actors: [{ name: "Studio" }],
    },
  };
}

export function savedLink(id: string): JsonObject {
  return {
    savable: {
      __typename: "ExternalUrl",
      id: "9",
      savable_permalink: "https://example.com/essay",
      savable_title: { text: "An essay" },
    },
    container_savable: {
      __typename: "Story",
      id: storyId(id),
      savable_permalink: `https://www.facebook.com/groups/type/posts/${id}/`,
    },
  };
}

/** Facebook streams the page info as its own document after the saves. */
export function savedReply(
  nodes: Array<JsonObject>,
  next: string | null,
): string {
  const edges = nodes.map((node) => ({ node }));
  return [
    { data: { viewer: { saver_info: { all_saves: { edges } } } } },
    {
      label: "Saved$defer$page_info",
      data: { page_info: { end_cursor: next, has_next_page: next !== null } },
    },
  ]
    .map((document) => JSON.stringify(document))
    .join("\n");
}

export function inlined(document: string): string {
  return `<script type="application/json" data-sjs>${document}</script>`;
}

export function postDocument(id: string): JsonObject {
  const photo = (n: number) => ({
    media: {
      __typename: "Photo",
      id: `${n}`,
      viewer_image: { uri: `https://scontent.xx.fbcdn.net/v/${n}.jpg` },
    },
  });
  return {
    node: {
      __typename: "Story",
      post_id: id,
      comet_sections: {
        content: {
          story: {
            message: { text: "Two color poster\nPrinted last week." },
            actors: [
              { name: "Studio", url: "https://www.facebook.com/studio" },
            ],
            attachments: [
              {
                styles: {
                  attachment: {
                    all_subattachments: { nodes: [photo(11), photo(12)] },
                  },
                },
              },
            ],
          },
        },
        context_layout: {
          story: {
            creation_time: 1_760_000_000,
            actors: [{ name: "Studio", profile_picture: { uri: IMAGE } }],
          },
        },
        feedback: {
          story: {
            comments: [
              { message: { text: "Nice" }, actors: [{ name: "Someone" }] },
              photo(99),
            ],
          },
        },
      },
    },
  };
}
