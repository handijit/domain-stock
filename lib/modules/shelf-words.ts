import fillText from "./fill-text";

const SHELF_CODE = /^([A-ZÇĞİÖŞÜ])-?(\d+)-(\d+)$/u;

/** A shelf code "A-03-2" in words, "A bloğu · 3. raf · 2. göz"; null for any other code. */
const shelfWords = (code: string, template: string): string | null => {
  const parts = SHELF_CODE.exec(code.trim());
  return parts === null
    ? null
    : fillText(template, {
        block: parts[1] as string,
        shelf: Number(parts[2]),
        bin: Number(parts[3]),
      });
};

export default shelfWords;
