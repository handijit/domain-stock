import { ReadOnlyProvider } from "@handijitcom/app-kit/react";
import type { Price4 } from "@handijitcom/decimal";
import { ToastHub } from "@handijitcom/ui";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { STOCK_TERMS } from "../../lib/index";
import {
  STOCK_ITEM_TEXTS as T,
  StockItemMovementTable,
  StockItemPage,
  StockItemStock,
  StockItemSummary,
  StockItemTextsProvider,
} from "../../lib/react";
import { apiOf, itemOf, movementOf, qty, refusalOf } from "../support/card";
import { violationsInBothThemes } from "../support/dom";
import { show } from "../support/program";

const press = (name: RegExp | string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};
const openTab = (name: RegExp): void => {
  fireEvent.click(screen.getByRole("tab", { name }));
};
const menu = async (name: string): Promise<HTMLElement> => {
  fireEvent.click(screen.getByRole("button", { name: "Diğer işlemler" }));
  return screen.findByRole("menuitem", { name });
};
const settle = () => act(() => Promise.resolve());

describe("StockItemPage", () => {
  test("shows the card, its stock and its movements with their links", async () => {
    const onOpenDocument = vi.fn();
    const onOpenSupplier = vi.fn();
    const onTabChange = vi.fn();
    show(
      <StockItemPage
        product="p1"
        api={apiOf()}
        back={{ label: "Ürünler", onClick: vi.fn() }}
        onOpenDocument={onOpenDocument}
        onOpenSupplier={onOpenSupplier}
        onTabChange={onTabChange}
      />
    );
    expect(await screen.findByText("Stokta 2 adet")).toBeTruthy();
    expect(
      screen.getByText("Bosch · Kritik seviye 3 adet · Stok kodu FLT-1")
    ).toBeTruthy();
    expect(screen.getByText("390,50 TL")).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
    press(/Yedek Parça A/);
    expect(onOpenSupplier).toHaveBeenCalledWith("s1");
    openTab(/Stok/);
    expect(onTabChange).toHaveBeenCalledWith("stock");
    expect(screen.getByText(T.stock.noShelf)).toBeTruthy();
    expect(screen.getByText("1,5 adet")).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
    openTab(/Hareketler/);
    expect(screen.getByText("+2")).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
    press(/Mal kabul MKB-1/);
    expect(onOpenDocument).toHaveBeenCalledWith({
      label: "Mal kabul MKB-1",
      id: "d1",
    });
  });

  test("enters stock and saves the settings, then reads the card again", async () => {
    const api = apiOf();
    show(<StockItemPage product="p1" api={api} />);
    await screen.findByText("Stokta 2 adet");
    press(T.head.enter);
    const quantity = screen.getByLabelText(/^Miktar/);
    fireEvent.change(quantity, { target: { value: "1" } });
    fireEvent.blur(quantity);
    api.view.mockResolvedValue(
      itemOf({
        belowCritical: false,
        stock: { ...itemOf().stock, onHand: qty(3) },
      })
    );
    press(T.entry.submit);
    expect(await screen.findByText("Stokta 3 adet")).toBeTruthy();
    expect(screen.queryByTestId("stock-entry-dialog")).toBeNull();
    expect(screen.getByText("Bosch · Stok kodu FLT-1")).toBeTruthy();
    fireEvent.click(await menu(T.head.settings));
    await screen.findByTestId("stock-settings-dialog");
    await settle();
    press("Vazgeç");
    await waitFor(() =>
      expect(screen.queryByTestId("stock-settings-dialog")).toBeNull()
    );
  });

  test("prints its labels and reads the shelf it was given", async () => {
    const api = apiOf(itemOf({ shelf: null }));
    const onShowLabel = vi.fn();
    show(
      <StockItemPage
        product="p1"
        api={api}
        term={STOCK_TERMS.part}
        onShowLabel={onShowLabel}
      />
    );
    await screen.findByText("Stokta 2 adet");
    press("Parça etiketi yazdır");
    press(T.print);
    await waitFor(() => expect(onShowLabel).toHaveBeenCalledTimes(1));
    press(T.head.shelfLabel);
    fireEvent.change(screen.getByLabelText(/^Raf yeri/), {
      target: { value: "A-09" },
    });
    press(T.print);
    await waitFor(() => expect(onShowLabel).toHaveBeenCalledTimes(2));
    expect(api.view).toHaveBeenCalledTimes(2);
  });

  test("takes the program's own facts, tabs and actions", async () => {
    const onEdit = vi.fn();
    const onOwn = vi.fn();
    const props = {
      product: "p1",
      api: apiOf(),
      activeTabId: "own",
      summary: () => <p>Kalite sınıfı</p>,
      tabs: () => [{ id: "own", label: "Galeri", content: "Resimler" }],
      actions: () => [{ id: "x", label: "Pasif yap", onSelect: onOwn }],
      onEdit,
    };
    const { rerender } = show(<StockItemPage {...props} />);
    expect(await screen.findByText("Resimler")).toBeTruthy();
    fireEvent.click(await menu(T.head.edit));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
    fireEvent.click(await menu("Pasif yap"));
    expect(onOwn).toHaveBeenCalled();
    rerender(<StockItemPage {...props} activeTabId="summary" />);
    expect(screen.getByText("Kalite sınıfı")).toBeTruthy();
  });

  test("shows the summary alone of a card that keeps no stock", async () => {
    show(
      <StockItemPage
        product="p1"
        api={apiOf(
          itemOf({
            tracksStock: false,
            brand: null,
            barcode: null,
            salePrice: null,
          })
        )}
        onShowLabel={vi.fn()}
      />
    );
    expect(await screen.findByText("Stok kodu FLT-1")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Stok/ })).toBeNull();
    expect(screen.queryByRole("button", { name: T.head.enter })).toBeNull();
    expect(screen.queryByText(T.fields.critical)).toBeNull();
  });

  test("keeps writes passive for a tracked card and while read-only", async () => {
    const isPassive = (name: string): boolean => {
      const button = screen.getByRole<HTMLButtonElement>("button", { name });
      return button.disabled || button.getAttribute("aria-disabled") === "true";
    };
    const { unmount } = show(
      <StockItemPage
        product="p1"
        api={apiOf(itemOf({ tracking: "serial" }))}
        hasShelves={false}
        onShowLabel={vi.fn()}
      />
    );
    await screen.findByText("Stokta 2 adet");
    expect(isPassive(T.head.enter)).toBe(true);
    expect(
      screen.queryByRole("button", { name: T.head.shelfLabel })
    ).toBeNull();
    unmount();
    // With the program's goods receipt, the next step opens it.
    const onReceive = vi.fn();
    const receiving = show(
      <StockItemPage
        product="p1"
        api={apiOf(itemOf({ tracking: "lot" }))}
        onReceive={onReceive}
      />
    );
    fireEvent.click(
      await screen.findByRole("button", { name: T.head.receive })
    );
    expect(onReceive).toHaveBeenCalledWith(
      expect.objectContaining({ tracking: "lot" })
    );
    receiving.unmount();
    show(
      <ReadOnlyProvider notice={{ message: "Salt okunur", tooltip: "Lisans" }}>
        <StockItemPage product="p1" api={apiOf()} onEdit={vi.fn()} />
      </ReadOnlyProvider>
    );
    await screen.findByText("Stokta 2 adet");
    expect(isPassive(T.head.enter)).toBe(true);
    // The settings open to be read; their save button is the passive one.
    fireEvent.click(await menu(T.head.settings));
    await screen.findByTestId("stock-settings-dialog");
    await settle();
    expect(isPassive(T.save)).toBe(true);
  });

  test("says why it could not be read, and reads it on asking again", async () => {
    const api = apiOf();
    api.view.mockRejectedValueOnce(refusalOf("Ürün bulunamadı."));
    show(<StockItemPage product="p1" api={api} />);
    expect(await screen.findByText("Ürün bulunamadı.")).toBeTruthy();
    press(/Yeniden dene|Tekrar dene/);
    expect(await screen.findByText("Stokta 2 adet")).toBeTruthy();
  });

  test("never shows another card's answer, and reads again on a new revision", async () => {
    const api = apiOf();
    let late: (item: ReturnType<typeof itemOf>) => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    api.view.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          late = resolve;
        })
    );
    api.view.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        })
    );
    const { rerender } = show(<StockItemPage product="p1" api={api} />);
    rerender(<StockItemPage product="p2" api={api} />);
    rerender(<StockItemPage product="p3" api={api} revision={1} />);
    expect(await screen.findByText("Stokta 2 adet")).toBeTruthy();
    late(itemOf({ name: "Eski ürün" }));
    fail(new Error("late"));
    await settle();
    expect(screen.queryByText("Eski ürün")).toBeNull();
    expect(screen.queryByText(T.failed)).toBeNull();
    rerender(<StockItemPage product="p3" api={api} revision={2} />);
    await waitFor(() => expect(api.view).toHaveBeenCalledTimes(4));
    await settle();
  });

  test("reads the movements beyond the first page, each once", async () => {
    const api = apiOf(itemOf(), [movementOf("m1"), movementOf("m2")], 3);
    show(
      <>
        <ToastHub />
        <StockItemPage product="p1" api={api} activeTabId="movements" />
      </>
    );
    expect(
      await screen.findByText("3 hareketin 2 tanesi gösteriliyor.")
    ).toBeTruthy();
    api.movements.mockRejectedValueOnce(refusalOf("Okunamadı."));
    press(T.movements.more);
    expect(await screen.findByText("Okunamadı.")).toBeTruthy();
    api.movements.mockResolvedValueOnce({
      total: 3,
      rows: [movementOf("m2"), movementOf("m3", { note: "Sonuncu" })],
    });
    press(T.movements.more);
    expect(await screen.findByText("Sonuncu")).toBeTruthy();
    expect(api.movements).toHaveBeenLastCalledWith({
      product: "p1",
      offset: 2,
    });
    expect(screen.getAllByText("+2")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: T.movements.more })).toBeNull();
  });

  test("drops the next page when the card was read again meanwhile", async () => {
    const api = apiOf(itemOf(), [movementOf("m1")], 2);
    const props = { product: "p1", api, activeTabId: "movements" };
    const { rerender } = show(<StockItemPage {...props} />);
    await screen.findByText("2 hareketin 1 tanesi gösteriliyor.");
    let answer: (page: { total: number; rows: never[] }) => void = () =>
      undefined;
    api.movements.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    press(T.movements.more);
    rerender(<StockItemPage {...props} revision="new" />);
    await waitFor(() => expect(api.view).toHaveBeenCalledTimes(2));
    await settle();
    answer({ total: 9, rows: [] });
    await settle();
    expect(screen.getByText("2 hareketin 1 tanesi gösteriliyor.")).toBeTruthy();
  });
});

describe("the page's parts on their own", () => {
  test("the summary takes the program's words and leaves unset facts blank", () => {
    show(
      <StockItemTextsProvider texts={{ fields: { shelf: "Dolap" } }}>
        <StockItemSummary
          item={itemOf({ shelf: null, critical: null, supplier: null })}
          onOpenSupplier={vi.fn()}
        />
        <StockItemSummary item={itemOf()} hasShelves={false} />
      </StockItemTextsProvider>
    );
    expect(screen.getAllByText("Dolap")).toHaveLength(1);
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("the summary says which prices are with VAT", () => {
    const { rerender } = show(<StockItemSummary item={itemOf()} />);
    screen.getByText("Alış fiyatı (KDV dahil)");
    screen.getByText("Satış fiyatı (KDV dahil)");
    screen.getByText("Ortalama maliyet (KDV hariç)");
    rerender(<StockItemSummary item={itemOf({ priceIncludesVat: false })} />);
    screen.getByText("Alış fiyatı (KDV hariç)");
    screen.getByText("Satış fiyatı (KDV hariç)");
  });

  test("the summary reads an average cost in whole kuruş", () => {
    show(
      <StockItemSummary item={itemOf({ averageCost: 3_636_364 as Price4 })} />
    );
    expect(screen.getByText("363,64 TL")).toBeTruthy();
  });

  test("the stock goes by warehouse without shelves, and lists the lots", async () => {
    show(
      <StockItemStock
        hasShelves={false}
        item={itemOf({
          stock: { ...itemOf().stock, onOrder: null },
          lots: [
            {
              id: "t1",
              lotNo: "L-26",
              expiresOn: "2027-12-31",
              status: "quarantine",
              onHand: qty(0.125),
            },
            {
              id: "t2",
              lotNo: "L-27",
              expiresOn: null,
              status: "released",
              onHand: qty(12.5),
            },
          ],
        })}
      />
    );
    expect(screen.queryByText(T.stock.onOrder)).toBeNull();
    expect(screen.getByText(T.stock.byWarehouse)).toBeTruthy();
    expect(screen.getByText("Karantinada")).toBeTruthy();
    expect(screen.getByText("31.12.2027")).toBeTruthy();
    expect(screen.getByText("0,125 adet")).toBeTruthy();
    expect(screen.getByText("12,5 adet")).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("the movements name kinds, warehouses, lots and serial numbers", () => {
    const rows = [
      movementOf("1", { kind: "assembly", direction: -1, lotNo: "L-26" }),
      movementOf("2", { kind: "other", direction: -1, document: null }),
      movementOf("3", { kind: "other", shelf: null }),
    ];
    const page = { total: 5, rows };
    const { rerender } = show(
      <StockItemMovementTable
        page={page}
        tracking="lot"
        hasWarehouses
        kinds={{ assembly: "Set birleştirme" }}
      />
    );
    for (const text of [
      "Set birleştirme",
      T.movements.in,
      T.movements.out,
      "L-26",
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByText("−2")).toHaveLength(2);
    expect(screen.getAllByText("Ana depo")).toHaveLength(3);
    // Without a way to open one, a document is plain words; without one to read more, no button.
    expect(screen.queryByRole("button", { name: /MKB-1/ })).toBeNull();
    expect(screen.queryByRole("button", { name: T.movements.more })).toBeNull();
    rerender(
      <StockItemMovementTable
        page={{
          total: 2,
          rows: [movementOf("1", { serialNo: "S1" }), movementOf("2")],
        }}
        tracking="serial"
        hasShelves={false}
      />
    );
    expect(screen.getByText("S1")).toBeTruthy();
    expect(screen.queryByText("A-01")).toBeNull();
  });
});
