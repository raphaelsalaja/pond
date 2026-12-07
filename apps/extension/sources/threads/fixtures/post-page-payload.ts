/**
 * The JSON script a directly opened Threads post page carries
 * (threads.com/@zuck/post/DgfgliqGxvH, recorded 2026-12-07), trimmed to the
 * post's own fields. The page never fetches this post through GraphQL.
 */
export const POST_PAGE_PAYLOAD = JSON.stringify({
  require: [
    [
      "ScheduledServerJS",
      "handle",
      null,
      [
        {
          __bbox: {
            require: [
              [
                "RelayPrefetchedStreamCache",
                "next",
                [],
                [
                  "adp_BarcelonaPostPageTargetQueryRelayPreloader_6b16aade4580b2065782838",
                  {
                    __bbox: {
                      complete: true,
                      result: {
                        data: {
                          media: {
                            code: "DgfgliqGxvH",
                            user: {
                              pk: "63055343223",
                              id: "63055343223",
                              username: "zuck",
                              full_name: "Mark Zuckerberg",
                              is_verified: true,
                            },
                            caption: { text: "Big Muse guy 😂" },
                            text_post_app_info: {
                              is_reply: false,
                              direct_reply_count: 289,
                              repost_count: 68,
                              quote_count: 29,
                              __typename: "XDTTextPostAppMediaInfo",
                            },
                            image_versions2: {
                              candidates: [
                                {
                                  url: "https://instagram.fdub5-2.fna.fbcdn.net/v/t51.82787-15/943536868_17999926386103224_6630496818325234167_n.webp",
                                  height: 1920,
                                  width: 1080,
                                },
                              ],
                            },
                            video_versions: null,
                            carousel_media: null,
                            media_type: 1,
                            original_width: 1080,
                            original_height: 1920,
                            like_count: 2406,
                            taken_at: 1_796_313_631,
                            permalink:
                              "https://www.threads.com/@zuck/post/DgfgliqGxvH",
                          },
                          viewer: null,
                        },
                        extensions: {},
                      },
                      sequence_number: 0,
                    },
                  },
                ],
              ],
            ],
          },
        },
      ],
    ],
  ],
});
