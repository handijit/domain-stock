import { ReadOnlyProvider } from "@handijitcom/app-kit/react";
import { ToastHub } from "@handijitcom/ui";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { STOCK_TERMS, StockError } from "../../lib/index";
import {
  ItemLabelDialog,
  ShelfLabelDialog,
  STOCK_ITEM_TEXTS as T,
  StockEntryDialog,
  StockSettingsDialog,
} from "../../lib/react";
import { apiOf, itemOf, LABEL, qty, refusalOf } from "../support/card";
import { violationsInBothThemes } from "../support/dom";
import { show } from "../support/program";

const type = (label: RegExp | string, value: string): void => {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};
const press = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};
const settle = () => act(() => Promise.resolve());

describe("StockEntryDialog", () => {
  test("asks for the quantity, then enters it onto the shelf", async () => {
    const api = apiOf();
    const onSaved = vi.fn();
    show(
      <>
        <ToastHub />
        <StockEntryDialog
          item={itemOf()}
          api={api}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </>
    );
    expect(await violationsInBothThemes()).toEqual([]);
    expect(screen.getByText("Stok girişi · Yağ filtresi")).toBeTruthy();
    press(T.entry.submit);
    expect(screen.getByText(T.entry.quantityMissing)).toBeTruthy();
    expect(api.enter).not.toHaveBeenCalled();
    type(/^Miktar \(adet\)/, "2,5");
    type(/^Raf yeri/, " B-02 ");
    type(/^Not/, " Sayım ");
    press(T.entry.submit);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.enter).toHaveBeenCalledWith({
      product: "p1",
      quantity: qty(2.5),
      shelf: "B-02",
      note: "Sayım",
    });
  });

  test("puts a refusal under its field, and any other above the form", async () => {
    const api = apiOf();
    show(
      <StockEntryDialog
        item={itemOf({ shelf: null })}
        api={api}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    type(/^Miktar/, "1");
    api.enter.mockRejectedValueOnce(refusalOf("Raf kapalı.", "shelf"));
    press(T.entry.submit);
    expect(await screen.findByText("Raf kapalı.")).toBeTruthy();
    expect(
      screen.getByLabelText(/^Raf yeri/).getAttribute("aria-invalid")
    ).toBe("true");
    api.enter.mockRejectedValueOnce(
      new StockError("Ürün bulunamadı.", "NOT_FOUND", {
        fields: [{ field: "product", message: "Ürün bulunamadı." }],
      })
    );
    press(T.entry.submit);
    expect(await screen.findByText("Ürün bulunamadı.")).toBeTruthy();
    expect(screen.queryByText("Raf kapalı.")).toBeNull();
    // An unexpected error's own text is never shown.
    api.enter.mockRejectedValueOnce(new Error("SQLITE_BUSY"));
    press(T.entry.submit);
    expect(await screen.findByText(T.failed)).toBeTruthy();
    expect(api.enter).toHaveBeenLastCalledWith({
      product: "p1",
      quantity: qty(1),
    });
  });

  test("asks which warehouse; the card's shelf is the main one's", async () => {
    const api = apiOf();
    const onSaved = vi.fn();
    show(
      <StockEntryDialog
        item={itemOf()}
        api={api}
        onClose={vi.fn()}
        onSaved={onSaved}
        warehouses={[
          { id: "w1", name: "Ana depo" },
          { id: "w2", name: "Kabin" },
        ]}
      />
    );
    const shelf = () => screen.getByLabelText<HTMLInputElement>(/^Raf yeri/);
    const choose = async (from: string, to: string) => {
      fireEvent.click(screen.getByRole("combobox", { name: /Depo/ }));
      fireEvent.click(await screen.findByRole("option", { name: to }));
      expect(from).not.toBe(to);
    };
    await choose("Ana depo", "Kabin");
    expect(shelf().value).toBe("");
    await choose("Kabin", "Ana depo");
    expect(shelf().value).toBe("A-01");
    type(/^Raf yeri/, "K-1");
    await choose("Ana depo", "Kabin");
    expect(shelf().value).toBe("K-1");
    type(/^Miktar/, "1");
    press(T.entry.submit);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.enter).toHaveBeenCalledWith({
      product: "p1",
      quantity: qty(1),
      warehouse: "w2",
      shelf: "K-1",
    });
  });

  test("has no shelf in a program without shelves, and waits while read-only", () => {
    show(
      <ReadOnlyProvider notice={{ message: "Salt okunur", tooltip: "Lisans" }}>
        <StockEntryDialog
          item={itemOf()}
          api={apiOf()}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          hasShelves={false}
        />
      </ReadOnlyProvider>
    );
    expect(screen.queryByLabelText(/^Raf yeri/)).toBeNull();
    const submit = screen.getByRole<HTMLButtonElement>("button", {
      name: T.entry.submit,
    });
    expect(
      submit.disabled || submit.getAttribute("aria-disabled") === "true"
    ).toBe(true);
  });
});

describe("StockSettingsDialog", () => {
  test("saves the shelf, the level and a searched supplier", async () => {
    const api = apiOf();
    const onSaved = vi.fn();
    show(
      <StockSettingsDialog
        item={itemOf()}
        term={STOCK_TERMS.part}
        api={api}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );
    await settle();
    expect(await violationsInBothThemes()).toEqual([]);
    expect(
      screen.getByText("Stok bunun altına inince parça uyarı renginde görünür.")
    ).toBeTruthy();
    type(/^Raf yeri/, " ");
    type(/^Kritik seviye/, "4,125");
    fireEvent.click(screen.getByRole("combobox", { name: /Tedarikçi/ }));
    // The supplier it has stays in the list whatever the search finds.
    api.suppliers.mockResolvedValueOnce([{ id: "s2", name: "Filtre Dünyası" }]);
    fireEvent.change(screen.getByPlaceholderText(T.settings.supplierSearch), {
      target: { value: "filtre" },
    });
    await waitFor(() =>
      expect(api.suppliers).toHaveBeenLastCalledWith("filtre")
    );
    expect(
      await screen.findByRole("option", { name: "Yedek Parça A" })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: "Filtre Dünyası" }));
    press(T.save);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.settings).toHaveBeenCalledWith({
      product: "p1",
      shelf: null,
      critical: qty(4.125),
      supplier: "s2",
    });
  });

  test("a text searched a second time is answered again", async () => {
    const api = apiOf();
    show(
      <StockSettingsDialog
        item={itemOf()}
        api={api}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    await settle();
    api.suppliers.mockResolvedValue([{ id: "s2", name: "Filtre Dünyası" }]);
    for (const times of [1, 2]) {
      fireEvent.click(screen.getByRole("combobox", { name: /Tedarikçi/ }));
      fireEvent.change(screen.getByPlaceholderText(T.settings.supplierSearch), {
        target: { value: "filtre" },
      });
      await waitFor(() =>
        expect(
          api.suppliers.mock.calls.filter(([text]) => text === "filtre")
        ).toHaveLength(times)
      );
      fireEvent.click(
        await screen.findByRole("option", { name: "Filtre Dünyası" })
      );
      expect(
        screen.getByRole("combobox", { name: /Tedarikçi/ }).textContent
      ).toContain("Filtre Dünyası");
    }
  });

  test("takes the supplier off, and lives through a failed search", async () => {
    const api = apiOf();
    api.suppliers.mockRejectedValue(new Error("x"));
    show(
      <StockSettingsDialog
        item={itemOf()}
        api={api}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    await settle();
    press(T.settings.supplierClear);
    type(/^Kritik seviye/, "");
    press(T.save);
    await waitFor(() =>
      expect(api.settings).toHaveBeenCalledWith({
        product: "p1",
        shelf: "A-01",
        critical: null,
        supplier: null,
      })
    );
  });

  test("leaves out what the program does not keep", async () => {
    const { settings, suppliers } = apiOf();
    const view = show(
      <StockSettingsDialog
        item={itemOf({ shelf: null, supplier: null })}
        api={{ settings }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        hasShelves={false}
      />
    );
    press(T.save);
    await waitFor(() =>
      expect(settings).toHaveBeenCalledWith({ product: "p1", critical: qty(3) })
    );
    view.unmount();
    // An answer after the dialog closed changes nothing.
    show(
      <StockSettingsDialog
        item={itemOf()}
        api={{ settings, suppliers }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    ).unmount();
    await settle();
  });
});

const choose = (size: string): void => {
  fireEvent.click(screen.getByRole("combobox", { name: /Etiket/ }));
  fireEvent.click(screen.getByRole("option", { name: size }));
};

describe("the label dialogs", () => {
  test("prints the item's labels", async () => {
    const api = apiOf();
    const onShowLabel = vi.fn();
    const onClose = vi.fn();
    show(
      <ItemLabelDialog
        item={itemOf()}
        term={STOCK_TERMS.part}
        api={api}
        onClose={onClose}
        onShowLabel={onShowLabel}
      />
    );
    expect(await violationsInBothThemes()).toEqual([]);
    expect(screen.getByText("Parça etiketi · Yağ filtresi")).toBeTruthy();
    for (const wrong of ["", "0", "501"]) {
      type(/^Adet/, wrong);
      press(T.print);
      expect(screen.getByText(T.itemLabel.countInvalid)).toBeTruthy();
    }
    type(/^Adet/, "3");
    press(T.print);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.itemLabel).toHaveBeenCalledWith({
      product: "p1",
      count: 3,
      size: "50x30",
    });
    expect(onShowLabel).toHaveBeenCalledWith(LABEL);
  });

  test("prints the shelf's label, asking for the shelf when there is none", async () => {
    const api = apiOf();
    const onShowLabel = vi.fn();
    const onShelfSaved = vi.fn();
    const props = {
      api,
      onClose: vi.fn(),
      onShowLabel,
      onShelfSaved,
      term: STOCK_TERMS.part,
    };
    const { rerender } = show(
      <ShelfLabelDialog {...props} item={itemOf({ shelf: null })} />
    );
    expect(await violationsInBothThemes()).toEqual([]);
    expect(
      screen.getByText(
        "Parçanın raf yeri yok; yazdığınız raf parçanın rafı olur."
      )
    ).toBeTruthy();
    press(T.print);
    expect(screen.getByText(T.shelfLabel.shelfMissing)).toBeTruthy();
    type(/^Raf yeri/, " A-02 ");
    press(T.print);
    await waitFor(() => expect(onShowLabel).toHaveBeenCalledTimes(1));
    expect(api.settings).toHaveBeenCalledWith({ product: "p1", shelf: "A-02" });
    expect(onShelfSaved).toHaveBeenCalledTimes(1);
    expect(api.shelfLabel).toHaveBeenCalledWith({
      product: "p1",
      size: "100x50",
    });
    rerender(<ShelfLabelDialog {...props} item={itemOf()} />);
    choose("60 × 40 mm");
    expect(screen.getByText("A-01")).toBeTruthy();
    press(T.print);
    await waitFor(() => expect(onShowLabel).toHaveBeenCalledTimes(2));
    expect(api.settings).toHaveBeenCalledTimes(1);
    expect(api.shelfLabel).toHaveBeenLastCalledWith({
      product: "p1",
      size: "60x40",
    });
  });

  test("prints the item's label in the size chosen, and says a refused one under it", async () => {
    const api = apiOf();
    api.itemLabel.mockRejectedValueOnce(refusalOf("Bu ölçü yok.", "size"));
    show(
      <ItemLabelDialog
        item={itemOf()}
        api={api}
        onClose={vi.fn()}
        onShowLabel={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("combobox", { name: /Etiket/ }));
    expect(
      screen.getAllByRole("option").map((each) => each.textContent)
    ).toEqual(["40 × 30 mm", "50 × 30 mm", "60 × 40 mm", "100 × 50 mm"]);
    fireEvent.click(screen.getByRole("option", { name: "100 × 50 mm" }));
    press(T.print);
    expect((await screen.findByText("Bu ölçü yok.")).textContent).toBe(
      "Bu ölçü yok."
    );
    expect(api.itemLabel).toHaveBeenCalledWith({
      product: "p1",
      count: 1,
      size: "100x50",
    });
    expect(await violationsInBothThemes()).toEqual([]);
  });
});
