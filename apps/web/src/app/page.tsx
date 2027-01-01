import { redirect } from "next/navigation";
import { LANDING_PATH } from "@/lib/auth-input";
import { requireAuthenticatedUser } from "@/server/auth/access";

export const dynamic = "force-dynamic";

export default async function Index() {
  await requireAuthenticatedUser();
  redirect(LANDING_PATH);
}
