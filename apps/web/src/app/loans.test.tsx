import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ executeSql: vi.fn(), requireAuthenticatedUser: vi.fn() }));
vi.mock("@/server/sql-text", () => ({ executeSql: mocks.executeSql }));
vi.mock("@/server/auth/access", () => ({ requireAuthenticatedUser: mocks.requireAuthenticatedUser }));

import LoansPage from "@/app/loans/page";
import { amountText, loanSourceUrl, LOANS_GONE_NOTE, LOANS_INVALID_FILTER, LOANS_READ_ERROR, maturityText, parseLoanFilters } from "@/lib/loan-maturities";
import { loanListSql } from "@/server/load-loan-maturities";

const URL_TEST = "https://www.sec.gov/Archives/edgar/data/9999999901/000000000099000001/test-only.htm";
const ROW = {
  id: "1", borrower_text: "TEST BORROWER A", registrant_name: "TEST BDC 1", registrant_cik: "9999999901", instrument_raw: null,
  section_raw: "First Lien Debt - TEST", maturity_year: 2028, maturity_month: 4, maturity_day: null, maturity_change: "LATER",
  prior_maturity_raw: "04/2027", principal_state: "REPORTED", principal_amount: "1000", principal_currency: "EUR", spread_state: "NOT_TAGGED",
  spread_percent: null, pik_state: "REPORTED", pik_percent: "2", pik_change: "NEW", report_date: "2099-09-30", source_fact_id: "f-1", document_url: URL_TEST,
};
const body = (rows: unknown[]) => ({
  ok: true,
  text: JSON.stringify({ total: rows.length, borrowers: rows.length, rows, coverage: [{ cik: "9999999901", name: "TEST BDC 1", report_date: "2099-09-30", compared_date: "2099-06-30", lines: 3, with_maturity: 2 }] }),
});
const open = async (params: Record<string, string> = {}) => render(await LoansPage({ searchParams: Promise.resolve(params) }));

describe("Maturing loans", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: "test" });
  });

  it("shows a loan with its unknown spread, change, and row-level source link", async () => {
    mocks.executeSql.mockResolvedValue(body([ROW]));
    await open();
    expect(screen.getByText("TEST BORROWER A")).toBeTruthy();
    expect(screen.getByText("Apr 2028")).toBeTruthy();
    expect(screen.getByText("Was 04/2027 (later)")).toBeTruthy();
    expect(screen.getByText("First Lien Debt")).toBeTruthy();
    expect(screen.getByText("EUR 1,000")).toBeTruthy();
    expect(screen.getByText("Unknown")).toBeTruthy();
    expect(screen.getByText("New since last filing")).toBeTruthy();
    expect(screen.getByRole("link", { name: "2099-09-30" }).getAttribute("href")).toBe(`${URL_TEST}#f-1`);
    expect(screen.getByText(/Maturity read on 2 of 3 loan lines/)).toBeTruthy();
  });

  it("does not call an unlisted loan repaid, and reports a failed read", async () => {
    mocks.executeSql.mockResolvedValue(body([]));
    const { unmount } = await open({ view: "gone" });
    expect(screen.getByText(LOANS_GONE_NOTE)).toBeTruthy();
    expect(screen.getByText(/not zero exposure/, { selector: "section > p" })).toBeTruthy();
    unmount();
    mocks.executeSql.mockResolvedValue({ ok: false });
    await open();
    expect(screen.getByText(LOANS_READ_ERROR)).toBeTruthy();
  });

  it("requires sign-in first and never queries an invalid filter", async () => {
    mocks.requireAuthenticatedUser.mockRejectedValueOnce(new Error("redirect"));
    await expect(LoansPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect");
    await open({ bdc: "1' OR '1'='1" });
    expect(screen.getByText(LOANS_INVALID_FILTER)).toBeTruthy();
    expect(mocks.executeSql).not.toHaveBeenCalled();
  });

  it("escapes search text and reads as bdc_reader", () => {
    const filters = parseLoanFilters({ q: "O'TEST%", pik: "1" });
    const sql = loanListSql(filters!, 2);
    expect(sql).toMatch(/^SET ROLE bdc_reader;/);
    expect(sql).toContain("'%O''TEST\\%%'");
    expect(sql).toContain("OFFSET 50");
  });

  it("keeps unknown values and refuses non-SEC links", () => {
    expect(maturityText(null, null, null)).toBe("Unknown");
    expect(maturityText(2099, 9, 30)).toBe("30 Sep 2099");
    expect(amountText("NOT_TAGGED", null, null)).toBe("Unknown");
    expect(amountText("REPORTED", "0", "USD")).toBe("USD 0");
    expect(loanSourceUrl("https://example.test/x", "f-1")).toBeNull();
  });
});
