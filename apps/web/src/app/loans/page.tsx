import { LoanMaturities } from "@/components/LoanMaturities";
import { LOANS_INVALID_FILTER, parseLoanFilters } from "@/lib/loan-maturities";
import { pageWindow } from "@/lib/portfolios";
import { requireAuthenticatedUser } from "@/server/auth/access";
import { loadLoanMaturities } from "@/server/load-loan-maturities";

export const dynamic = "force-dynamic";

export default async function LoansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAuthenticatedUser();
  const params = await searchParams;
  const filters = parseLoanFilters(params);
  if (filters == null) {
    return <p className="text-sm">{LOANS_INVALID_FILTER}</p>;
  }
  const requested = Number(typeof params.page === "string" ? params.page : "1");
  const list = await loadLoanMaturities(filters, requested);
  return <LoanMaturities list={list} filters={filters} window={pageWindow(requested, list.borrowers)} />;
}
