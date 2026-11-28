"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/security/auth-client";
import { ShieldCheck, Lock, Mail, KeyRound } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTwoFactor, setNeedsTwoFactor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
          setError(res.error.message ?? "رمز التحقق غير صحيح / Invalid MFA code");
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
        setError(res.error.message ?? "بيانات الدخول غير صحيحة / Invalid credentials");
        return;
      }

      if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setNeedsTwoFactor(true);
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="bg-emerald-950 text-white px-6 py-6">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-emerald-800/70">
              <ShieldCheck className="w-6 h-6 text-emerald-200" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">
                مستشفى ولي العهد — نظام القوى العاملة والبصمة
              </h1>
              <p className="text-xs text-emerald-200/90 mt-0.5">
                Waly Al Ahd Workforce & Biometric Management
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {!needsTwoFactor ? (
            <>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  البريد الإلكتروني / Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute top-3 start-3" />
                  <input
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@walyalahd.local"
                    className="w-full ps-9 pe-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  كلمة المرور / Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute top-3 start-3" />
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full ps-9 pe-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>
            </>
          ) : (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                رمز المصادقة الثنائية (TOTP) / Two-Factor Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute top-3 start-3" />
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  className="w-full ps-9 pe-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {loading
              ? "جاري التحقق..."
              : needsTwoFactor
                ? "تحقق من الرمز / Verify MFA"
                : "تسجيل الدخول / Sign In"}
          </button>

          <p className="text-xs text-slate-500 text-center pt-1">
            الحسابات تُنشأ حصرياً عبر إدارة النظام — Argon2id & Scoped RBAC
          </p>
        </form>
      </div>
    </div>
  );
}
