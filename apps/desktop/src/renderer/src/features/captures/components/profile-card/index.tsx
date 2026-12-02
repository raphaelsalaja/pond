import { IconBadgeCheck } from "@pond/icons";
import type { ProfileCardData } from "@shared/profile-card";
import { createElement } from "react";
import { getSourceIcon } from "@/features/sources";
import styles from "./styles.module.css";

function compactCount(value: number): string {
  return new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: value < 10_000 ? 0 : 1,
  }).format(value);
}

function statLabel(value: number, singular: string, plural: string): string {
  return value === 1 ? singular : plural;
}

/** Order sets degradation priority: following is the weakest signal, so it is the segment the wrap clip drops first. */
function stats(data: ProfileCardData): Array<string> {
  const out: Array<string> = [];
  if (data.followers !== undefined) {
    out.push(
      `${compactCount(data.followers)} ${statLabel(data.followers, "Follower", "Followers")}`,
    );
  }
  if (data.posts !== undefined) {
    out.push(
      `${compactCount(data.posts)} ${statLabel(data.posts, "Post", "Posts")}`,
    );
  }
  if (data.following !== undefined) {
    out.push(`${compactCount(data.following)} Following`);
  }
  return out;
}

function initials(data: ProfileCardData): string {
  const source = data.name ?? data.handle ?? data.platform;
  return source
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function ProfileCard({
  data,
  scheme,
}: {
  data: ProfileCardData;
  scheme: "light" | "dark";
}) {
  const counts = stats(data);
  const displayName =
    data.name ?? (data.handle ? `@${data.handle}` : data.platform);
  const platformIcon = data.source ? getSourceIcon(data.source) : null;
  return (
    <div className={styles.card} data-scheme={scheme}>
      <div className={styles.platform}>
        {platformIcon
          ? createElement(platformIcon, {
              className: styles.icon,
              width: 28,
              height: 28,
              "aria-hidden": true,
            })
          : null}
        <span>{data.platform}</span>
      </div>
      <div className={styles.body}>
        {data.avatarUrl ? (
          <img className={styles.avatar} src={data.avatarUrl} alt="" />
        ) : (
          <div className={styles.monogram} aria-hidden="true">
            {initials(data)}
          </div>
        )}
        <div className={styles.identity}>
          <div className={styles["name-row"]}>
            <p className={styles.name}>{displayName}</p>
            {data.verified ? (
              <IconBadgeCheck
                className={styles.verified}
                size={26}
                title="Verified"
              />
            ) : null}
          </div>
          {data.name && data.handle ? (
            <p className={styles.handle}>@{data.handle}</p>
          ) : null}
          {counts.length > 0 ? (
            <p className={styles.stats}>
              {counts.map((count) => (
                <span key={count} className={styles.stat}>
                  {count}
                </span>
              ))}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
