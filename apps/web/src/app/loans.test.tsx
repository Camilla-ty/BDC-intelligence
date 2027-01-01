import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ executeSql: vi.fn(), requireAuthenticatedUser: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/server/sql-text", () => ({ executeSql: mocks.executeSql }));
vi.mock("@/server/auth/access", () => ({ requireAuthenticatedUser: mocks.requireAuthenticatedUser }));

import LoansPage from "@/app/loans/page";
import { amountText, filingSummary, loanSourceUrl, LOANS_GONE_NOTE, LOANS_INVALID_FILTER, LOANS_READ_ERROR, maturityText, pageNumbers, parseLoanFilters, pikSummary, spreadSummary, spreadText } from "@/lib/loan-maturities";
import { loanListSql } from "@/server/load-loan-maturities";

const URL_TEST = "https://www.sec.gov/Archives/edgar/data/9999999901/000000000099000001/test-only.htm";
const ROW = {
  id: "1", borrower_text: "TEST BORROWER A", registrant_name: "TEST BDC 1", registrant_cik: "9999999901", instrument_raw: null,
  section_raw: "First Lien Debt - TEST", maturity_year: 2028, maturity_month: 4, maturity_day: null, maturity_change: "LATER",
  prior_maturity_raw: "04/2027", principal_state: "REPORTED", principal_amount: "1000", principal_currency: "EUR", spread_state: "NOT_TAGGED",
  spread_percent: null, pik_state: "REPORTED", pik_percent: "2", pik_change: "NEW", report_date: "2099-09-30", source_fact_id: "f-1", document_url: URL_TEST,
};
const GROUP = {
  borrower: "TEST BORROWER A", missing: 0, changed: true,
  totals: [{ currency: "EUR", amount: "1000" }], loans: [ROW],
};
const body = (groups: unknown[], borrowers = groups.length) => ({
  ok: true,
  text: JSON.stringify({ total: borrowers, borrowers, groups, tickers: { "9999999901": "TESTX" }, coverage: [{ cik: "9999999901", name: "TEST BDC 1", report_date: "2099-09-30", compared_date: "2099-06-30", lines: 3, with_maturity: 2 }] }),
});
const open = async (params: Record<string, string> = {}) => render(await LoansPage({ searchParams: Promise.resolve(params) }));

describe("Maturing loans", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: "test" });
  });

  it("shows one row per borrower and opens its loans with unknown values and source links", async () => {
    mocks.executeSql.mockResolvedValue(body([GROUP]));
    await open();
    const button = screen.getByRole("button", { name: "TEST BORROWER A" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Date changed")).toBeTruthy();
    expect(screen.getByText("EUR 1,000")).toBeTruthy();
    // A closed row already carries the spread, PIK, and filing of its loan.
    expect(screen.getByText("See filing")).toBeTruthy();
    expect(screen.getByText("2%")).toBeTruthy();
    const filing = screen.getByRole("link", { name: "2099-09-30" });
    expect(filing.getAttribute("href")).toBe(`${URL_TEST}#f-1`);
    fireEvent.click(filing);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("TESTX").getAttribute("title")).toBe("TEST BDC 1");
    expect(screen.getByRole("option", { name: "TESTX · TEST BDC 1" })).toBeTruthy();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const loans = within(screen.getByRole("rowgroup", { name: "Loans to TEST BORROWER A" }));
    const columns = screen.getAllByRole("columnheader").length;
    for (const row of screen.getAllByRole("row")) expect(row.children).toHaveLength(columns);
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(loans.getByText("Apr 2028")).toBeTruthy();
    expect(loans.getByText("Was 04/2027 (later)")).toBeTruthy();
    expect(loans.getByText("First Lien Debt")).toBeTruthy();
    expect(loans.getByText("See filing")).toBeTruthy();
    expect(loans.getByText("New since last filing")).toBeTruthy();
    expect(loans.getByRole("link", { name: "2099-09-30" }).getAttribute("href")).toBe(`${URL_TEST}#f-1`);
    fireEvent.click(button);
    expect(screen.queryByRole("rowgroup", { name: "Loans to TEST BORROWER A" })).toBeNull();
    expect(screen.getByText(/Maturity read on 2 of 3 loan lines/)).toBeTruthy();
  });

  it("keeps currencies apart and does not total a group with a missing amount", async () => {
    const other = { ...ROW, id: "2", maturity_month: 9, registrant_cik: "9999999902", registrant_name: "TEST BDC 2" };
    mocks.executeSql.mockResolvedValue(body([
      { ...GROUP, loans: [ROW, other], totals: [{ currency: "EUR", amount: "1000" }, { currency: "USD", amount: "2000.5" }] },
      { ...GROUP, borrower: "TEST BORROWER B", missing: 1, loans: [{ ...ROW, id: "3" }, { ...ROW, id: "4" }] },
    ]));
    await open();
    expect(screen.getByText("USD 2,000.5")).toBeTruthy();
    // No single SEC ticker: the full name is shown instead.
    expect(screen.getByText("TEST BDC 2")).toBeTruthy();
    expect(screen.getByText("Apr 2028 – Sep 2028")).toBeTruthy();
    expect(screen.getByText("No single amount on 1 of 2 loans")).toBeTruthy();
    expect(screen.getAllByText("EUR 1,000")).toHaveLength(1);
  });

  it("shows the range, every page number, and a disabled Previous on the first page", async () => {
    mocks.executeSql.mockResolvedValue(body([GROUP], 203));
    await open();
    expect(screen.getAllByText("Showing 1–50 of 203 borrowers")).toHaveLength(2);
    const pages = within(screen.getByRole("navigation", { name: "Pages, top" }));
    expect(pages.getByText("1").getAttribute("aria-current")).toBe("page");
    expect(pages.getByRole("link", { name: "Page 5" }).getAttribute("href")).toContain("page=5");
    expect(pages.queryByRole("link", { name: /Previous/ })).toBeNull();
    expect(pages.getByRole("link", { name: /Next/ }).getAttribute("href")).toContain("page=2");
    expect(pageNumbers(10, 20)).toEqual([1, null, 9, 10, 11, null, 20]);
    expect(pageNumbers(1, 0)).toEqual([]);
  });

  it("applies a filter as soon as it is chosen and searches on Enter", async () => {
    mocks.executeSql.mockResolvedValue(body([GROUP]));
    await open();
    fireEvent.change(screen.getByLabelText("Maturity"), { target: { value: "2028" } });
    expect(mocks.push).toHaveBeenLastCalledWith("/loans?view=current&years=2028");
    fireEvent.change(screen.getByLabelText("Borrower"), { target: { value: " TEST " } });
    expect(mocks.push).toHaveBeenCalledTimes(1);
    fireEvent.submit(screen.getByRole("search"));
    expect(mocks.push).toHaveBeenLastCalledWith("/loans?view=current&years=2028&q=TEST");
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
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

  it("summarizes rates and filings without hiding a missing value", () => {
    expect(spreadSummary(["8.75%", "10%", "6.5%"])).toEqual({ text: "6.5% – 10%", note: null });
    expect(spreadSummary(["8%", "8%", "Not reported"])).toEqual({ text: "8%", note: "No single spread on 1 of 3 loans" });
    expect(spreadSummary(["Not reported", "Not reported"])).toEqual({ text: "Not reported", note: null });
    expect(spreadSummary(["Not reported", "See filing"])).toEqual({ text: "See filing", note: null });
    expect(spreadText("NOT_TAGGED", null, "NOT_TAGGED")).toBe("Not reported");
    expect(spreadText("NOT_TAGGED", null, "REPORTED")).toBe("See filing");
    expect(pikSummary(["Not reported", "11%"])).toEqual({ text: "11%", note: "On 1 of 2 loans" });
    expect(pikSummary(["Not reported"])).toEqual({ text: "Not reported", note: null });
    const loan = (url: string | null) => ({ reportDate: "2099-09-30", sourceUrl: url });
    expect(filingSummary([loan(`${URL_TEST}#f-1`), loan(`${URL_TEST}#f-2`)])).toEqual({ text: "2099-09-30", url: URL_TEST, note: null });
    expect(filingSummary([loan(`${URL_TEST}#f-1`), loan(`${URL_TEST}x#f-1`)])).toEqual({ text: "2099-09-30", url: null, note: "2 filings" });
    expect(filingSummary([loan(null)]).text).toBe("Unavailable");
  });

  it("keeps unknown values and refuses non-SEC links", () => {
    expect(maturityText(null, null, null)).toBe("Unknown");
    expect(maturityText(2099, 9, 30)).toBe("30 Sep 2099");
    expect(amountText("NOT_TAGGED", null, null)).toBe("Unknown");
    expect(amountText("REPORTED", "0", "USD")).toBe("USD 0");
    expect(loanSourceUrl("https://example.test/x", "f-1")).toBeNull();
  });
});
