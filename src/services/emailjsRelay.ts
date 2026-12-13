import { api } from "./api";

export interface EmailJsBrowserRelay {
  provider: "emailjs";
  outboxId: number | null;
  serviceId: string;
  templateId: string;
  publicKey: string;
  templateParams: Record<string, string>;
}

/**
 * Dispatches an EmailJS message directly from the browser when server-side non-browser API calls are restricted,
 * then notifies the backend so the outbox item is recorded as delivered.
 */
export async function sendEmailJsFromBrowser(relay: EmailJsBrowserRelay): Promise<void> {
  const response = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      service_id: relay.serviceId,
      template_id: relay.templateId,
      user_id: relay.publicKey,
      template_params: relay.templateParams,
    }),
  });

  if (!response.ok) {
    const errorText = (await response.text().catch(() => "")).trim();
    throw new Error(errorText || `EmailJS browser send failed (${response.status}).`);
  }

  if (relay.outboxId) {
    await api("/api/settings/email/outbox-sent", {
      method: "POST",
      body: JSON.stringify({ outboxId: relay.outboxId }),
    });
  }
}
