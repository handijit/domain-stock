import { useReadOnly } from "@handijitcom/app-kit/react";
import type { Qty4 } from "@handijitcom/decimal";
import type { AccountId } from "@handijitcom/domain-product";
import {
  DEFAULT_ITEM_LABEL_SIZE,
  DEFAULT_SHELF_LABEL_SIZE,
  fillText,
  ITEM_LABEL_SIZES,
  SHELF_LABEL_SIZES,
} from "@handijitcom/domain-stock";
import type {
  ItemLabelSize,
  ShelfLabelSize,
  StockItemView,
  StockLabel,
  StockTerm,
  WarehouseId,
} from "@handijitcom/domain-stock";
import {
  Alert,
  Combobox,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  Input,
  ReadOnlyValue,
  ScaledInput,
  Select,
  toast,
} from "@handijitcom/ui";
import type { FieldChildProps } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import type { StockItemApi } from "./api";
import { NO_PROBLEM, problemOf, sayWith, useStockItemTexts } from "./words";
import type { FormProblem } from "./words";

/** What every dialog of the card takes. */
type StockDialogProps = {
  readonly item: StockItemView;
  /** What the program calls the card; default "Ürün". */
  readonly term?: StockTerm;
  readonly onClose: () => void;
};

/** A dialog's one running submit and what was refused. */
const useSubmit = (fields: readonly string[]) => {
  const texts = useStockItemTexts();
  const [problem, setProblem] = useState<FormProblem>(NO_PROBLEM);
  const [isSubmitting, setSubmitting] = useState(false);
  return {
    problem,
    isSubmitting,
    refuse: (field: string, message: string): void =>
      setProblem({ fields: { [field]: message }, general: null }),
    submit: async (work: () => Promise<void>): Promise<void> => {
      setSubmitting(true);
      setProblem(NO_PROBLEM);
      try {
        await work();
      } catch (error) {
        setProblem(problemOf(error, texts, fields));
      } finally {
        setSubmitting(false);
      }
    },
  };
};

/** A form's row: a labelled control with its hint and its refusal under it. */
const Row = ({
  label,
  hint,
  error,
  isRequired = false,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string | undefined;
  readonly isRequired?: boolean;
  readonly children: (props: FieldChildProps) => ReactNode;
}): ReactElement => (
  <FormGridItem span={12}>
    <Field
      label={label}
      isRequired={isRequired}
      {...(hint === undefined ? {} : { hint })}
      {...(error === undefined ? {} : { error })}
    >
      {children}
    </Field>
  </FormGridItem>
);

/** The label's size; the default one reads as `defaultText`. */
const SizeRow = <Size extends string>({
  sizes,
  defaultSize,
  defaultText,
  value,
  error,
  onChange,
}: {
  readonly sizes: readonly Size[];
  readonly defaultSize: Size;
  readonly defaultText: string;
  readonly value: Size;
  readonly error: string | undefined;
  readonly onChange: (size: Size) => void;
}): ReactElement => {
  const texts = useStockItemTexts();
  const wordsOf = (size: Size): string => {
    if (size === defaultSize) return defaultText;
    const [width, height] = size.split("x") as [string, string];
    return fillText(texts.sizeOption, { width, height });
  };
  return (
    <Row label={texts.sizeLabel} error={error}>
      {(props) => (
        <Select<Size>
          id={props.id}
          label={texts.sizeLabel}
          options={sizes.map((size) => ({ value: size, label: wordsOf(size) }))}
          value={value}
          onChange={onChange}
        />
      )}
    </Row>
  );
};

/** The submit button's state while the program is read-only: passive, saying why. */
const useWriteLock = () => {
  const notice = useReadOnly();
  return notice === null
    ? {}
    : { isSubmitDisabled: true, submitDisabledReason: notice.tooltip };
};

/** Props of `StockEntryDialog`. */
type StockEntryDialogProps = StockDialogProps & {
  readonly api: Pick<StockItemApi, "enter">;
  readonly onSaved: () => void;
  readonly hasShelves?: boolean;
  /** The warehouses stock may be entered into, the main one first; asked when there are several. */
  readonly warehouses?: readonly {
    readonly id: WarehouseId;
    readonly name: string;
  }[];
};

/** Stok girişi: a quantity onto the card's shelf, or the one named. */
const StockEntryDialog = ({
  item,
  term,
  api,
  onClose,
  onSaved,
  hasShelves = true,
  warehouses = [],
}: StockEntryDialogProps): ReactElement => {
  const texts = useStockItemTexts();
  const say = sayWith(term);
  const words = texts.entry;
  const main = warehouses[0]?.id ?? null;
  const own = item.shelf?.code ?? "";
  const [quantity, setQuantity] = useState<number | null>(null);
  const [warehouse, setWarehouse] = useState(main);
  const [shelf, setShelf] = useState(own);
  const [note, setNote] = useState("");
  const form = useSubmit(["quantity", "shelf", "note", "warehouse"]);
  const lock = useWriteLock();
  const submit = (): void => {
    if (quantity === null || quantity <= 0) {
      form.refuse("quantity", words.quantityMissing);
      return;
    }
    void form.submit(async () => {
      await api.enter({
        product: item.id,
        quantity: quantity as Qty4,
        ...(warehouse === null ? {} : { warehouse }),
        ...(!hasShelves || shelf.trim() === "" ? {} : { shelf: shelf.trim() }),
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      });
      toast.success(words.done);
      onSaved();
    });
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={say(words.title, { name: item.name })}
      submitLabel={words.submit}
      onSubmit={submit}
      isSubmitting={form.isSubmitting}
      isDirty={
        quantity !== null || note !== "" || shelf !== own || warehouse !== main
      }
      error={form.problem.general}
      size="compact"
      testId="stock-entry-dialog"
      {...lock}
    >
      <FormGrid>
        <Row
          label={say(words.quantity, { unit: item.unit })}
          error={form.problem.fields.quantity}
          isRequired
        >
          {(props) => (
            <ScaledInput
              {...props}
              scaleDigits={4}
              value={quantity}
              onChange={setQuantity}
            />
          )}
        </Row>
        {warehouses.length > 1 ? (
          <Row label={words.warehouse} error={form.problem.fields.warehouse}>
            {(props) => (
              <Select<string>
                id={props.id}
                label={words.warehouse}
                options={warehouses.map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
                value={warehouse}
                onChange={(next) => {
                  setWarehouse(next);
                  // The card's shelf is the main warehouse's.
                  if (shelf === own || shelf === "")
                    setShelf(next === main ? own : "");
                }}
              />
            )}
          </Row>
        ) : null}
        {hasShelves ? (
          <Row
            label={words.shelf}
            hint={say(words.shelfHint)}
            error={form.problem.fields.shelf}
          >
            {(props) => (
              <Input
                {...props}
                maxLength={40}
                value={shelf}
                onChange={(event) => setShelf(event.target.value)}
              />
            )}
          </Row>
        ) : null}
        <Row label={words.note} error={form.problem.fields.note}>
          {(props) => (
            <Input
              {...props}
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Row>
      </FormGrid>
    </FormDialog>
  );
};

/** Props of `StockSettingsDialog`. */
type StockSettingsDialogProps = StockDialogProps & {
  readonly api: Pick<StockItemApi, "settings" | "suppliers">;
  readonly onSaved: () => void;
  readonly hasShelves?: boolean;
};

type Supplier = { readonly id: AccountId; readonly name: string };

/** The card's supplier, searched for by name; the one it has can be taken off. */
const SupplierPicker = ({
  id,
  value,
  onChange,
  search,
}: {
  readonly id: string;
  readonly value: Supplier | null;
  readonly onChange: (value: Supplier | null) => void;
  readonly search: NonNullable<StockItemApi["suppliers"]>;
}): ReactElement => {
  const words = useStockItemTexts().settings;
  // A new object each time: the same text asked again is read again.
  const [asked, setAsked] = useState({ text: "" });
  const [found, setFound] = useState<readonly Supplier[] | null>(null);
  const latest = useRef(search);
  useEffect(() => {
    latest.current = search;
  });
  useEffect(() => {
    let isLive = true;
    const take = (rows: readonly Supplier[]): void => {
      if (isLive) setFound(rows);
    };
    latest.current(asked.text).then(take, () => take([]));
    return () => {
      isLive = false;
    };
  }, [asked]);
  const rows = found ?? [];
  const options =
    value === null || rows.some((row) => row.id === value.id)
      ? rows
      : [value, ...rows];
  return (
    <Combobox<string>
      id={id}
      label={words.supplier}
      labels={{
        placeholder: words.supplierPlaceholder,
        searchPlaceholder: words.supplierSearch,
        emptyMessage: words.supplierEmpty,
        clearLabel: words.supplierClear,
      }}
      options={options.map((row) => ({ value: row.id, label: row.name }))}
      value={value?.id ?? null}
      onChange={(next) =>
        onChange(options.find((row) => row.id === next) ?? null)
      }
      onSearch={(text) => {
        setFound(null);
        setAsked({ text });
      }}
      isLoading={found === null}
      isClearable
    />
  );
};

/** Stok ayarları: the card's shelf, critical level and supplier. */
const StockSettingsDialog = ({
  item,
  term,
  api,
  onClose,
  onSaved,
  hasShelves = true,
}: StockSettingsDialogProps): ReactElement => {
  const texts = useStockItemTexts();
  const say = sayWith(term);
  const words = texts.settings;
  const own = item.shelf?.code ?? "";
  const [shelf, setShelf] = useState(own);
  const [critical, setCritical] = useState<number | null>(item.critical);
  const [supplier, setSupplier] = useState<Supplier | null>(item.supplier);
  const form = useSubmit(["shelf", "critical", "supplier"]);
  const lock = useWriteLock();
  const { suppliers } = api;
  const submit = (): void => {
    void form.submit(async () => {
      await api.settings({
        product: item.id,
        critical: critical as Qty4 | null,
        ...(hasShelves
          ? { shelf: shelf.trim() === "" ? null : shelf.trim() }
          : {}),
        ...(suppliers === undefined ? {} : { supplier: supplier?.id ?? null }),
      });
      toast.success(texts.saved);
      onSaved();
    });
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={say(words.title, { name: item.name })}
      submitLabel={texts.save}
      onSubmit={submit}
      isSubmitting={form.isSubmitting}
      isDirty={
        shelf !== own ||
        critical !== item.critical ||
        supplier?.id !== item.supplier?.id
      }
      error={form.problem.general}
      size="compact"
      testId="stock-settings-dialog"
      {...lock}
    >
      <FormGrid>
        {hasShelves ? (
          <Row label={words.shelf} error={form.problem.fields.shelf}>
            {(props) => (
              <Input
                {...props}
                maxLength={40}
                value={shelf}
                onChange={(event) => setShelf(event.target.value)}
              />
            )}
          </Row>
        ) : null}
        <Row
          label={say(words.critical, { unit: item.unit })}
          hint={say(words.criticalHint)}
          error={form.problem.fields.critical}
        >
          {(props) => (
            <ScaledInput
              {...props}
              scaleDigits={4}
              min={0}
              value={critical}
              onChange={setCritical}
            />
          )}
        </Row>
        {suppliers === undefined ? null : (
          <Row label={words.supplier} error={form.problem.fields.supplier}>
            {(props) => (
              <SupplierPicker
                id={props.id}
                value={supplier}
                onChange={setSupplier}
                search={suppliers}
              />
            )}
          </Row>
        )}
      </FormGrid>
    </FormDialog>
  );
};

/** Props of `ItemLabelDialog`. */
type ItemLabelDialogProps = StockDialogProps & {
  readonly api: Required<Pick<StockItemApi, "itemLabel">>;
  /** Opens the label in the program's document preview. */
  readonly onShowLabel: (label: StockLabel) => void;
};

/** Ürün etiketi: its size and how many; printed from the document preview. */
const ItemLabelDialog = ({
  item,
  term,
  api,
  onClose,
  onShowLabel,
}: ItemLabelDialogProps): ReactElement => {
  const texts = useStockItemTexts();
  const say = sayWith(term);
  const words = texts.itemLabel;
  const [count, setCount] = useState<number | null>(1);
  const [size, setSize] = useState<ItemLabelSize>(DEFAULT_ITEM_LABEL_SIZE);
  const form = useSubmit(["count", "size"]);
  const submit = (): void => {
    if (count === null || count < 1 || count > 500) {
      form.refuse("count", words.countInvalid);
      return;
    }
    void form.submit(async () => {
      onShowLabel(await api.itemLabel({ product: item.id, count, size }));
      onClose();
    });
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={say(words.title, { name: item.name })}
      submitLabel={texts.print}
      onSubmit={submit}
      isSubmitting={form.isSubmitting}
      error={form.problem.general}
      size="compact"
      testId="item-label-dialog"
    >
      <FormGrid>
        <SizeRow
          sizes={ITEM_LABEL_SIZES}
          defaultSize={DEFAULT_ITEM_LABEL_SIZE}
          defaultText={words.size}
          value={size}
          error={form.problem.fields.size}
          onChange={setSize}
        />
        <Row label={words.count} error={form.problem.fields.count} isRequired>
          {(props) => (
            <ScaledInput
              {...props}
              scaleDigits={0}
              value={count}
              onChange={setCount}
            />
          )}
        </Row>
      </FormGrid>
    </FormDialog>
  );
};

/** Props of `ShelfLabelDialog`. */
type ShelfLabelDialogProps = StockDialogProps & {
  readonly api: Pick<StockItemApi, "settings"> &
    Required<Pick<StockItemApi, "shelfLabel">>;
  readonly onShowLabel: (label: StockLabel) => void;
  /** The card got the shelf typed here: its page reads it again. */
  readonly onShelfSaved: () => void;
};

/** Raf etiketi: its size and the card's shelf, asked for and kept when it has none. */
const ShelfLabelDialog = ({
  item,
  term,
  api,
  onClose,
  onShowLabel,
  onShelfSaved,
}: ShelfLabelDialogProps): ReactElement => {
  const texts = useStockItemTexts();
  const say = sayWith(term);
  const words = texts.shelfLabel;
  const [shelf, setShelf] = useState("");
  const [size, setSize] = useState<ShelfLabelSize>(DEFAULT_SHELF_LABEL_SIZE);
  const form = useSubmit(["shelf", "size"]);
  const lock = useWriteLock();
  const isMissing = item.shelf === null;
  const submit = (): void => {
    if (isMissing && shelf.trim() === "") {
      form.refuse("shelf", words.shelfMissing);
      return;
    }
    void form.submit(async () => {
      if (isMissing) {
        await api.settings({ product: item.id, shelf: shelf.trim() });
        onShelfSaved();
      }
      onShowLabel(await api.shelfLabel({ product: item.id, size }));
      onClose();
    });
  };
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title={say(words.title, { name: item.name })}
      submitLabel={texts.print}
      onSubmit={submit}
      isSubmitting={form.isSubmitting}
      isDirty={shelf !== ""}
      error={form.problem.general}
      size="compact"
      testId="shelf-label-dialog"
      {...(isMissing ? lock : {})}
    >
      <FormGrid>
        {item.shelf === null ? (
          <>
            <FormGridItem span={12}>
              <Alert tone="info">{say(words.noShelf)}</Alert>
            </FormGridItem>
            <Row
              label={words.shelf}
              error={form.problem.fields.shelf}
              isRequired
            >
              {(props) => (
                <Input
                  {...props}
                  maxLength={40}
                  value={shelf}
                  onChange={(event) => setShelf(event.target.value)}
                />
              )}
            </Row>
          </>
        ) : (
          <FormGridItem span={12}>
            <ReadOnlyValue label={words.shelf} value={item.shelf.code} />
          </FormGridItem>
        )}
        <SizeRow
          sizes={SHELF_LABEL_SIZES}
          defaultSize={DEFAULT_SHELF_LABEL_SIZE}
          defaultText={words.size}
          value={size}
          error={form.problem.fields.size}
          onChange={setSize}
        />
      </FormGrid>
    </FormDialog>
  );
};

export {
  ItemLabelDialog,
  ShelfLabelDialog,
  StockEntryDialog,
  StockSettingsDialog,
};
export type {
  ItemLabelDialogProps,
  ShelfLabelDialogProps,
  StockEntryDialogProps,
  StockSettingsDialogProps,
};
