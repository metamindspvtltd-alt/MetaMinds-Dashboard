let csrfToken = "";

export function getCsrfToken(): string {
  return csrfToken;
}

export function setCsrfToken(token: string): void {
  csrfToken = token;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const send = () =>
    fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.method && options.method !== "GET" ? { "X-CSRF-Token": csrfToken } : {}),
        ...options.headers,
      },
    });

  let response = await send();
  let payload: Record<string, unknown> = {};
  const readPayload = async (result: Response) => {
    if (!result.headers.get("content-type")?.includes("application/json")) return {};
    const body: unknown = await result.json().catch(() => ({}));
    return body && typeof body === "object" ? body as Record<string, unknown> : {};
  };
  payload = await readPayload(response);

  if (
    response.status === 403 &&
    payload.error === "Your session expired. Refresh the page and try again." &&
    options.method !== "GET"
  ) {
    const sessionResponse = await fetch("/api/auth/me", { credentials: "same-origin" });
    const session = await sessionResponse.json().catch(() => ({}));
    if (sessionResponse.ok && session.csrfToken) {
      csrfToken = session.csrfToken;
      response = await send();
      payload = await readPayload(response);
    }
  }

  if (
    response.status === 401 &&
    !["/api/auth/login", "/api/auth/logout", "/api/auth/me"].includes(path) &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new Event("metaminds:session-expired"));
  }

  if (!response.ok) {
    const error = typeof payload.error === "string"
      ? payload.error
      : response.headers.get("content-type")?.includes("application/json")
        ? `The portal request failed (HTTP ${response.status}).`
        : `The portal server returned a non-API response (HTTP ${response.status}). Configure Hostinger to run the Node.js app with npm start; static-only publishing does not provide the login API.`;
    throw new Error(error);
  }
  if (typeof payload.csrfToken === "string") csrfToken = payload.csrfToken;
  return payload as T;
}

export function formatDate(value?: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${value.slice(0, 10)}T00:00:00`)
  );
}

export function formatTime(value?: string | null, timezone = "Asia/Kolkata"): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(
    new Date(value)
  );
}

export function durationLabel(minutes?: number | null): string {
  if (minutes === null || minutes === undefined) return "In progress";
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function shortEmployeeId(id?: string | null): string {
  if (!id) return "";
  const trimmed = id.trim();
  const parts = trimmed.split("-");
  const last = parts[parts.length - 1];
  return last ? `#${last}` : trimmed;
}
