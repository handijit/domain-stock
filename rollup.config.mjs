import typescript from "@rollup/plugin-typescript";
import { dts } from "rollup-plugin-dts";

// One build per entry (section 21): no chunk is shared between entries. An entry that needs
// another reaches it by the published name, so a program that loads several entries has one
// `StockError` class and one `STOCK_TEXTS`.
const ENTRIES = ["index", "sqlite", "testing"];

// The peers, Node's own modules and this package's entries are never bundled.
const isExternal = (id) =>
  id.startsWith("node:") ||
  id === "@handijitcom/data" ||
  id.startsWith("@handijitcom/data/") ||
  id === "@handijitcom/date" ||
  id === "@handijitcom/decimal" ||
  id === "@handijitcom/tr" ||
  id === "@handijitcom/domain-product" ||
  id.startsWith("@handijitcom/domain-product/") ||
  id === "@handijitcom/domain-stock" ||
  id.startsWith("@handijitcom/domain-stock/");

// TypeScript alone downlevels to the tsconfig target; no Babel anywhere.
const ts = () =>
  typescript({ tsconfig: "./tsconfig.json", noEmitOnError: true });

const javascript = (entry) => ({
  input: `./lib/${entry}.ts`,
  external: isExternal,
  output: [
    { file: `./build/${entry}.mjs`, format: "es", sourcemap: true },
    {
      file: `./build/${entry}.cjs`,
      format: "cjs",
      exports: "named",
      sourcemap: true,
    },
  ],
  plugins: [ts()],
});

// One bundled declaration per entry, written twice: TypeScript reads the format of a
// declaration file from its extension, so the ESM entry needs a .d.mts next to the .d.ts.
const declarations = (entry) => ({
  input: `./lib/${entry}.ts`,
  external: isExternal,
  output: [
    { file: `./build/${entry}.d.ts`, format: "es" },
    { file: `./build/${entry}.d.mts`, format: "es" },
  ],
  plugins: [dts({ tsconfig: "./tsconfig.json" })],
});

export default [...ENTRIES.map(javascript), ...ENTRIES.map(declarations)];
