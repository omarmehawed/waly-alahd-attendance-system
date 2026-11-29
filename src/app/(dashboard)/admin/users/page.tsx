import { redirect } from "next/navigation";

export default function AdminUsersRedirectPage() {
  redirect("/admin/settings?tab=users");
}
