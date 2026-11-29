"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { authClient } from "@/security/auth-client";
import { Button } from "@/components/ui/enterprise";
import { Globe, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const locale = useLocale();
  const tAuth = useTranslations("auth");
  const tApp = useTranslations("app");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTwoFactor, setNeedsTwoFactor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function toggleLocale() {
    const next = locale === "ar" ? "en" : "ar";
    document.cookie = `waly_locale=${next}; path=/; max-age=31536000; SameSite=Lax`;
    router.refresh();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (needsTwoFactor) {
        const res = await authClient.twoFactor.verifyTotp({
          code: totpCode.trim(),
        });
        if (res.error) {
          setError(tAuth("invalidTotp"));
          return;
        }
        router.push("/dashboard");
        router.refresh();
        return;
      }

      const res = await authClient.signIn.email({
        email: email.trim(),
        password,
      });

      if (res.error) {
        setError(tAuth("invalidCredentials"));
        return;
      }

      if (
        (res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect
      ) {
        setNeedsTwoFactor(true);
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setError(tAuth("invalidCredentials"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md mb-3 flex justify-end">
        <button
          type="button"
          data-testid="login-locale-switcher"
          onClick={toggleLocale}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shadow-2xs"
        >
          <Globe className="w-3.5 h-3.5" />
          <span>{tApp("switchLang")}</span>
        </button>
      </div>

      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="bg-emerald-950 text-white px-6 py-6">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 rounded-xl bg-emerald-800/75 shrink-0">
              <ShieldCheck className="w-6 h-6 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold leading-snug">
                {tAuth("title")}
              </h1>
              <p className="text-xs text-emerald-200/90 mt-0.5">
                {tAuth("subtitle")}
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          {!needsTwoFactor ? (
            <>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700">
                  {tAuth("emailLabel")}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute top-3 start-3 pointer-events-none" />
                  <input
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={tAuth("emailPlaceholder")}
                    className="w-full h-10 ps-9 pe-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700">
                  {tAuth("passwordLabel")}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute top-3 start-3 pointer-events-none" />
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tAuth("passwordPlaceholder")}
                    className="w-full h-10 ps-9 pe-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700">
                {tAuth("totpLabel")}
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute top-3 start-3 pointer-events-none" />
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder={tAuth("totpPlaceholder")}
                  className="w-full h-10 ps-9 pe-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            loading={loading}
            className="w-full mt-2"
          >
            {loading
              ? tAuth("verifying")
              : needsTwoFactor
                ? tAuth("verifyTotpButton")
                : tAuth("signInButton")}
          </Button>

          <p className="text-xs text-slate-500 text-center pt-1 leading-relaxed">
            {tAuth("adminControlledNotice")}
          </p>
        </form>
      </div>
    </div>
  );
}
