import type { Mailer } from "./ports";

/** Sends sign-in codes through Resend. */
export function createResendMailer(options: {
  apiKey: string;
  from: string;
  fetch?: typeof fetch;
}): Mailer {
  const send = options.fetch ?? fetch;
  return {
    async sendCode(email, code) {
      const response = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: options.from,
          to: [email],
          subject: `${code} is your Pond sign-in code`,
          text: [
            `Enter ${code} in Pond to sign in to Pond Sync.`,
            "",
            "The code works for 10 minutes. If you didn't ask for it, you can ignore this email.",
          ].join("\n"),
        }),
      });
      if (!response.ok) {
        throw new Error(`Resend answered ${response.status}.`);
      }
    },
  };
}

/** Prints codes instead of sending them, for a server on your own computer. */
export function createConsoleMailer(
  // oxlint-disable-next-line no-console -- the self-hosted server shows sign-in codes in its terminal
  print: (line: string) => void = console.log,
): Mailer {
  return {
    async sendCode(email, code) {
      print(`Pond Sync sign-in code for ${email}: ${code}`);
    },
  };
}
