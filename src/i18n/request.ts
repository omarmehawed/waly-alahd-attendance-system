import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export default getRequestConfig(async () => {
  const store = await cookies();
  const raw = store.get("waly_locale")?.value;
  const locale = raw === "en" ? "en" : "ar";
  const messages =
    locale === "en"
      ? (await import("./messages/en.json")).default
      : (await import("./messages/ar.json")).default;

  return {
    locale,
    messages,
  };
});
