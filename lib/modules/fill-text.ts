const MARK = /\{(\w+)\}/g;

/**
 * A sentence with its `{name}` marks filled in; a mark without a value stays as it is. Only the
 * values' own fields count: `{constructor}` is no value of a plain object.
 */
const fillText = (
  text: string,
  values: Readonly<Record<string, string | number>> = {}
): string =>
  text.replace(MARK, (mark, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : mark
  );

export default fillText;
