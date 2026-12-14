import { createApp } from "./app";
import { createStripeBilling } from "./billing";
import { createConsoleMailer, createResendMailer } from "./mail";
import type { ObjectStore, SqlDatabase } from "./ports";

/** Pond Sync on Cloudflare: a Worker, accounts in D1 and encrypted Library objects in R2. */
export interface Env {
  DB: SqlDatabase;
  OBJECTS: ObjectStore;
  PUBLIC_URL: string;
  QUOTA_GB?: string;
  TRIAL_DAYS?: string;
  EMAIL_FROM?: string;
  CODE_PEPPER: string;
  RESEND_API_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_ID?: string;
  STRIPE_AUTOMATIC_TAX?: string;
}

const GB = 1024 ** 3;

export function appFor(env: Env) {
  const billing =
    env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID
      ? createStripeBilling({
          secretKey: env.STRIPE_SECRET_KEY,
          webhookSecret: env.STRIPE_WEBHOOK_SECRET,
          priceId: env.STRIPE_PRICE_ID,
          automaticTax: env.STRIPE_AUTOMATIC_TAX === "true",
        })
      : null;
  const mail =
    env.RESEND_API_KEY && env.EMAIL_FROM
      ? createResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM })
      : createConsoleMailer();
  return createApp({
    db: env.DB,
    objects: env.OBJECTS,
    mail,
    billing,
    config: {
      publicUrl: env.PUBLIC_URL.replace(/\/+$/, ""),
      quotaBytes: Number(env.QUOTA_GB ?? "100") * GB,
      trialDays: Number(env.TRIAL_DAYS ?? "14"),
      codePepper: env.CODE_PEPPER,
    },
  });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return appFor(env).fetch(request);
  },
};
