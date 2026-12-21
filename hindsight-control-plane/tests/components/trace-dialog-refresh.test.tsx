// @vitest-environment jsdom
/**
 * The request group (trace) window's Refresh button: it loads calls the run made after the
 * window opened, and keeps the call the user selected.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { LLMRequestEntry } from "@/lib/api";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const call = (id: string, startedAt: string): LLMRequestEntry => ({
  id,
  bank_id: "bank",
  operation: "retain",
  scope: `scope_${id}`,
  trace_id: "trace-1",
  span_id: null,
  parent_span_id: null,
  provider: null,
  model: null,
  status: "success",
  started_at: startedAt,
  ended_at: startedAt,
  duration_ms: 10,
  input_tokens: null,
  output_tokens: null,
  thoughts_tokens: null,
  cached_tokens: null,
  total_tokens: null,
  input: null,
  output: null,
  error: null,
  llm_info: {},
  metadata: {},
});

const first = call("a", "2026-01-01T00:00:00Z");
const second = call("b", "2026-01-01T00:00:01Z");
const third = call("c", "2026-01-01T00:00:02Z");

const listLLMRequests = vi.fn();
const getLLMRequest = vi.fn((_bank: string, id: string) =>
  Promise.resolve([first, second, third].find((c) => c.id === id))
);
vi.mock("@/lib/api", () => ({ client: { listLLMRequests, getLLMRequest } }));

const { TraceDialog } = await import("@/components/llm-requests-view");

afterEach(cleanup);

const row = (id: string) =>
  screen
    .getAllByText(`scope_${id}`)
    .map((el) => el.closest("button"))
    .find((button) => button !== null)!;

describe("TraceDialog refresh", () => {
  it("loads calls made after the window opened and keeps the selected call", async () => {
    listLLMRequests.mockResolvedValueOnce({ items: [second, first] });
    render(<TraceDialog bankId="bank" entry={first} open onOpenChange={() => {}} />);

    await screen.findAllByText("scope_b");
    expect(screen.queryByText("scope_c")).toBeNull();
    fireEvent.click(row("b"));
    expect(row("b").classList.contains("bg-muted")).toBe(true);

    listLLMRequests.mockResolvedValueOnce({ items: [first, second, third] });
    getLLMRequest.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "refresh" }));

    await screen.findAllByText("scope_c");
    expect(listLLMRequests).toHaveBeenLastCalledWith("bank", { trace_id: "trace-1", limit: 500 });
    expect(row("b").classList.contains("bg-muted")).toBe(true);
    expect(row("a").classList.contains("bg-muted")).toBe(false);
    await waitFor(() => expect(getLLMRequest).toHaveBeenCalledWith("bank", "b"));
  });

  it("keeps the loaded calls when a refresh fails", async () => {
    listLLMRequests.mockResolvedValueOnce({ items: [first, second] });
    render(<TraceDialog bankId="bank" entry={first} open onOpenChange={() => {}} />);
    await screen.findAllByText("scope_b");

    listLLMRequests.mockRejectedValueOnce(new Error("down"));
    const refresh = screen.getByRole("button", { name: "refresh" });
    fireEvent.click(refresh);

    await waitFor(() => expect((refresh as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getAllByText("scope_b").length).toBeGreaterThan(0);
  });
});
