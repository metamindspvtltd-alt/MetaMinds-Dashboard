import "./load-env.mjs";

export const isProduction = process.env.NODE_ENV === "production";
const configuredPort = process.env.PORT?.trim();
export const port = Number(configuredPort || 3001);
export const host = process.env.HOST?.trim() || (isProduction ? "" : "0.0.0.0");
const rawAppUrl = process.env.APP_URL?.trim() || (isProduction ? "https://metamindspvtltd.in" : "http://localhost:5173");
export const appUrl = new URL(rawAppUrl);

if (isProduction && (!configuredPort || !/^\d+$/.test(configuredPort))) {
  throw new Error("Production PORT must be provided by the hosting platform.");
}
if (isProduction && !host) {
  throw new Error("Production HOST must be explicitly configured for the hosting platform.");
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}
if (isProduction && appUrl.protocol !== "https:") {
  throw new Error("Production APP_URL must use HTTPS.");
}
