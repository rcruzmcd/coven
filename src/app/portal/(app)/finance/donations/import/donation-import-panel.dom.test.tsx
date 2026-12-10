import { describe, expect, mock, test } from "bun:test";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as actualNavigation from "next/navigation";

mock.module("next/navigation", () => ({
  ...actualNavigation,
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

const importCalls: unknown[][] = [];
mock.module("./actions", () => ({
  importDonationsAction: async (...args: unknown[]) => {
    importCalls.push(args);
    return { error: "stubbed" };
  },
}));

// Drive itself is covered by google-drive-button.dom.test.tsx and
// google-drive.test.ts (a Sheet's CSV export included); here a pick hands back
// the File a finished one would: a CSV, or a Sheet exported as one.
const driveAccept: (string | undefined)[] = [];
mock.module("@/components/portal/google-drive-button", () => ({
  GoogleDriveButton: (props: {
    accept?: string;
    hint?: React.ReactNode;
    onFiles: (files: File[]) => void;
  }) => {
    driveAccept.push(props.accept);
    return (
      <>
        <button
          type="button"
          onClick={() =>
            props.onFiles([new File([CSV], "Sheet.csv", { type: "text/csv" })])
          }
        >
          From Google Drive
        </button>
        <p>{props.hint}</p>
      </>
    );
  },
}));

const CSV = [
  "Date,Name,Email,Amount",
  "2026-11-01,Ada,ada@example.com,25.00",
].join("\n");

const { DonationImportPanel } = await import("./donation-import-panel");

describe("DonationImportPanel from Google Drive (#1636)", () => {
  test("a CSV or Sheet from Drive reads its columns like a local CSV", async () => {
    const { container } = render(
      <DonationImportPanel
        timeZone="America/New_York"
        savedMapping={{}}
        savedProcessorLabel=""
      />,
    );
    expect(driveAccept.at(-1)).toBe(".csv,text/csv");
    expect(screen.getByText(/first sheet only/)).toBeTruthy();
    expect(container.querySelector('[id^="import-map-"]')).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "From Google Drive" }),
    );

    await waitFor(() =>
      expect(
        (screen.getByLabelText("Or paste the export") as HTMLTextAreaElement)
          .value,
      ).toBe(CSV),
    );
    // The column-mapping step opened on the Drive file's headers.
    expect(container.querySelector('[id^="import-map-"]')).not.toBeNull();
  });
});

describe("DonationImportPanel event picker (#1954)", () => {
  const NET_CSV = [
    "Transaction ID,Date,Net",
    "tx_1,2026-11-01T15:00:00Z,25.00",
  ].join("\n");

  test("the summary names the chosen event, and the import carries it", async () => {
    const user = userEvent.setup();
    render(
      <DonationImportPanel
        timeZone="America/New_York"
        savedMapping={{}}
        savedProcessorLabel="Example Giving"
        events={[
          {
            id: "event-1",
            name: "Winter Swap",
            starts_at: "2026-12-14T18:00:00Z",
          },
        ]}
      />,
    );

    await user.type(
      screen.getByLabelText("Or paste the export"),
      NET_CSV.replace(/\n/g, "{Enter}"),
    );
    await user.click(screen.getByRole("button", { name: "Read columns" }));
    expect(screen.getByText(/1 row ready/)).not.toHaveTextContent("linked to");

    await user.click(screen.getByLabelText("All rows belong to"));
    const listbox = await screen.findByRole("listbox");
    await user.click(
      within(listbox).getByRole("option", { name: /Winter Swap/ }),
    );

    expect(screen.getByText(/1 row ready/)).toHaveTextContent(
      "Each new row will be linked to Winter Swap.",
    );

    await user.click(screen.getByRole("button", { name: "Import 1 donation" }));
    await waitFor(() => expect(importCalls).toHaveLength(1));
    expect(importCalls[0][3]).toBe("event-1");
  });

  test("no events, no picker", async () => {
    const user = userEvent.setup();
    render(
      <DonationImportPanel
        timeZone="America/New_York"
        savedMapping={{}}
        savedProcessorLabel=""
      />,
    );
    await user.type(
      screen.getByLabelText("Or paste the export"),
      "Transaction ID{Enter}tx_1",
    );
    await user.click(screen.getByRole("button", { name: "Read columns" }));
    expect(screen.queryByLabelText("All rows belong to")).toBeNull();
  });
});
