import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/loans" }));

import { PrimaryNav } from "@/components/PrimaryNav";

const labels = () => screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

describe("PrimaryNav", () => {
  it("shows only Login when signed out", () => {
    render(<PrimaryNav signedIn={false} isAdmin={false} />);
    expect(labels()).toEqual([["Login", "/login"]]);
  });

  it("puts Maturing loans first and hides the legacy pages from every user", () => {
    const { unmount } = render(<PrimaryNav signedIn isAdmin={false} />);
    expect(labels()).toEqual([["Maturing loans", "/loans"], ["Account", "/account"]]);
    unmount();
    render(<PrimaryNav signedIn isAdmin />);
    expect(labels()).toEqual([["Maturing loans", "/loans"], ["Account", "/account"], ["Admin", "/admin"]]);
  });
});
