import { z } from "zod";
import { hmacSha256, sameText } from "./secrets";

/** What the service asks of a payment provider. Stripe is the one it ships with. */
export interface Billing {
  checkout(input: {
    accountId: string;
    email: string;
    customer: string | null;
    successUrl: string;
    cancelUrl: string;
  }): Promise<string>;
  portal(input: { customer: string; returnUrl: string }): Promise<string>;
  cancel(subscription: string): Promise<void>;
  /** Checks a webhook's signature and returns the event, or null when it doesn't verify. */
  verify(
    body: string,
    signature: string | null,
    now: number,
  ): Promise<BillingEvent | null>;
}

const StripeEvent = z.object({
  id: z.string(),
  type: z.string(),
  /** Seconds since 1970, as Stripe sends it. */
  created: z.number(),
  data: z.object({ object: z.unknown() }),
});

export interface BillingEvent {
  id: string;
  type: string;
  created: number;
  object: unknown;
}

/** The parts of a Checkout Session the service reads. */
export const CheckoutSession = z.object({
  client_reference_id: z.string().nullish(),
  customer: z.string().nullish(),
  subscription: z.string().nullish(),
  payment_status: z.string().nullish(),
});

/** The parts of a Subscription the service reads. */
export const Subscription = z.object({
  id: z.string(),
  customer: z.string().nullish(),
  status: z.string().nullish(),
  metadata: z.record(z.string(), z.string()).nullish(),
  current_period_end: z.number().nullish(),
  items: z
    .object({
      data: z.array(z.object({ current_period_end: z.number().nullish() })),
    })
    .nullish(),
});
export type Subscription = z.infer<typeof Subscription>;

const StripeUrl = z.object({ url: z.string() });
const StripeDeleted = z.object({ id: z.string() });
const StripeFailure = z.object({
  error: z.object({ message: z.string().optional() }).optional(),
});

export interface StripeOptions {
  secretKey: string;
  webhookSecret: string;
  /** The price of the Pond Sync plan. */
  priceId: string;
  /** Turns on Stripe Tax at checkout. */
  automaticTax?: boolean;
  fetch?: typeof fetch;
}

/** Stripe signs each webhook within this many seconds of sending it. */
const SIGNATURE_TOLERANCE_SECONDS = 300;

export class BillingError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

export function createStripeBilling(options: StripeOptions): Billing {
  const send = options.fetch ?? fetch;

  async function call<T>(
    schema: z.ZodType<T>,
    method: "POST" | "DELETE",
    path: string,
    form = new URLSearchParams(),
  ): Promise<T> {
    const response = await send(`https://api.stripe.com/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${options.secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: method === "POST" ? form.toString() : undefined,
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = StripeFailure.safeParse(body);
      throw new BillingError(
        response.status,
        (parsed.success ? parsed.data.error?.message : undefined) ??
          `Stripe answered ${response.status}.`,
      );
    }
    return schema.parse(body);
  }

  return {
    async checkout(input) {
      const form = new URLSearchParams({
        mode: "subscription",
        "line_items[0][price]": options.priceId,
        "line_items[0][quantity]": "1",
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.accountId,
        "subscription_data[metadata][account]": input.accountId,
        allow_promotion_codes: "true",
      });
      if (input.customer) form.set("customer", input.customer);
      else form.set("customer_email", input.email);
      if (options.automaticTax) form.set("automatic_tax[enabled]", "true");
      return (await call(StripeUrl, "POST", "checkout/sessions", form)).url;
    },
    async portal(input) {
      const form = new URLSearchParams({
        customer: input.customer,
        return_url: input.returnUrl,
      });
      return (await call(StripeUrl, "POST", "billing_portal/sessions", form))
        .url;
    },
    async cancel(subscription) {
      await call(
        StripeDeleted,
        "DELETE",
        `subscriptions/${encodeURIComponent(subscription)}`,
      );
    },
    async verify(body, header, now) {
      if (!header) return null;
      let timestamp = Number.NaN;
      const signatures: Array<string> = [];
      for (const part of header.split(",")) {
        const [name, value = ""] = part.split("=", 2);
        if (name === "t") timestamp = Number(value);
        if (name === "v1") signatures.push(value);
      }
      if (!Number.isFinite(timestamp) || signatures.length === 0) return null;
      if (Math.abs(now / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS)
        return null;
      const expected = await hmacSha256(
        options.webhookSecret,
        `${timestamp}.${body}`,
      );
      if (!signatures.some((signature) => sameText(signature, expected)))
        return null;
      const parsed = StripeEvent.safeParse(JSON.parse(body));
      if (!parsed.success) return null;
      const event = parsed.data;
      return {
        id: event.id,
        type: event.type,
        created: event.created,
        object: event.data.object,
      };
    },
  };
}

/** Stripe's subscription statuses that let an account write. `past_due` keeps working while Stripe retries the card. */
export const WRITING_STATUSES = new Set(["active", "trialing", "past_due"]);

/** When a subscription's current period ends, in milliseconds, wherever this API version puts it. */
export function periodEnd(subscription: Subscription): number | null {
  const seconds =
    subscription.current_period_end ??
    subscription.items?.data[0]?.current_period_end ??
    null;
  return seconds === null ? null : seconds * 1000;
}
