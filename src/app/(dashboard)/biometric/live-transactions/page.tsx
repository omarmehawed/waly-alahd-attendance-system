import { redirect } from "next/navigation";

export default function LiveTransactionsRedirectPage() {
  redirect("/biometric/raw-transactions?tab=live");
}
