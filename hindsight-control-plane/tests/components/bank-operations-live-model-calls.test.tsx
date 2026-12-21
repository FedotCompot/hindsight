// @vitest-environment jsdom
/**
 * A processing operation's details pick up the model calls it makes after they opened,
 * and a call's trace links back to the operation on the Operations tab.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("operation=op-live"),
  useRouter: () => ({ push }),
}));

vi.mock("@/lib/bank-context", () => ({
  useBank: () => ({ currentBank: "bank-a" }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let operationStatus = "processing";
const getOperationStatus = vi.fn(async () => ({
  operation_id: "op-live",
  status: operationStatus,
  operation_type: "consolidation",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:09Z",
  completed_at: operationStatus === "completed" ? "2026-12-01T10:00:09Z" : null,
  error_message: null,
  result_metadata: {},
  child_operations: [],
}));

const call = {
  id: "r1",
  trace_id: "t-consolidation",
  operation: "consolidation",
  scope: "consolidation_call",
  status: "success",
  started_at: "2026-12-01T10:00:01Z",
  ended_at: "2026-12-01T10:00:03Z",
  total_tokens: 100,
  metadata: { operation_id: "op-live" },
};

let recorded: (typeof call)[] = [];
const listLLMRequests = vi.fn(async () => ({ items: recorded, total: recorded.length }));

vi.mock("@/lib/api", () => ({
  client: {
    listOperations: vi.fn(async () => ({ operations: [], total: 0 })),
    getOperationStatus: (...args: unknown[]) => getOperationStatus(...(args as [])),
    listLLMRequests: (...args: unknown[]) => listLLMRequests(...(args as [])),
    getLLMRequest: vi.fn(async () => call),
    cancelOperation: vi.fn(),
    deleteOperation: vi.fn(),
    retryOperation: vi.fn(),
  },
}));

vi.mock("@/components/document-chunk-modal", () => ({ DocumentChunkModal: () => null }));

const { BankOperationsView } = await import("@/components/bank-operations-view");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  operationStatus = "processing";
  recorded = [];
});

describe("BankOperationsView model calls of a running operation", () => {
  it("lists the calls made after the details opened", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BankOperationsView />);

    await waitFor(() => expect(listLLMRequests).toHaveBeenCalled());
    expect(screen.queryByText("modelCalls")).toBeNull();

    recorded = [call];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(await screen.findByText("modelCalls")).toBeTruthy();
    expect(screen.getByText(/runSummary \{"calls":1,"tokens":"100"/)).toBeTruthy();
  });

  it("does not look for calls while the operation is pending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    operationStatus = "pending";
    recorded = [call];
    render(<BankOperationsView />);

    await waitFor(() => expect(getOperationStatus).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    expect(listLLMRequests).not.toHaveBeenCalled();
    expect(screen.queryByText("modelCalls")).toBeNull();
  });

  it("lists the calls once a pending operation starts processing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    operationStatus = "pending";
    render(<BankOperationsView />);
    await waitFor(() => expect(getOperationStatus).toHaveBeenCalled());

    operationStatus = "processing";
    recorded = [call];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(await screen.findByText(/runSummary \{"calls":1,"tokens":"100"/)).toBeTruthy();

    recorded = [call, { ...call, id: "r2" }];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(await screen.findByText(/runSummary \{"calls":2,"tokens":"200"/)).toBeTruthy();
  });

  it("stops re-reading the calls once the operation has ended", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    operationStatus = "completed";
    recorded = [call];
    render(<BankOperationsView />);

    expect(await screen.findByText("modelCalls")).toBeTruthy();
    const reads = listLLMRequests.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    expect(listLLMRequests.mock.calls.length).toBe(reads);
  });

  it("links a call's trace to the operation on the Operations tab", async () => {
    operationStatus = "completed";
    recorded = [call];
    render(<BankOperationsView />);

    fireEvent.click(await screen.findByText(/runSummary/));
    const link = await screen.findByRole("button", { name: "op-live".slice(0, 8) });
    fireEvent.click(link);

    expect(push).toHaveBeenCalledWith(
      expect.stringContaining("bankConfigTab=operations&operation=op-live")
    );
  });
});
