import typescript from "@rollup/plugin-typescript";
import { dts } from "rollup-plugin-dts";

// One build per entry (section 21): no chunk is shared between entries. An entry that needs
// another reaches it by the published name, so a program that loads several entries has one
// `StockError` class and one `STOCK_TEXTS`.
const ENTRIES = ["index", "sqlite", "react", "testing"];
// Components and hooks: a client module for React Server Components bundlers. Rollup drops
// module-level directives, so the boundary is written on the output files.
const CLIENT_BANNER = '"use client";';

// The peers, Node's own modules and this package's entries are never bundled.
const external = [
  /^node:/,
  /^react($|\/)/,
  /^react-dom($|\/)/,
  /^@handijitcom\//,
];

// TypeScript alone downlevels to the tsconfig target; no Babel anywhere.
const ts = () =>
  typescript({ tsconfig: "./tsconfig.json", noEmitOnError: true });

const bannerOf = (entry) => (entry === "react" ? CLIENT_BANNER : undefined);

const javascript = (entry) => ({
  input: `./lib/${entry}.ts`,
  external,
  output: [
    {
      file: `./build/${entry}.mjs`,
      format: "es",
      sourcemap: true,
      banner: bannerOf(entry),
    },
    {
      file: `./build/${entry}.cjs`,
      format: "cjs",
      exports: "named",
      sourcemap: true,
      banner: bannerOf(entry),
    },
  ],
  plugins: [ts()],
});

// One bundled declaration per entry, written twice: TypeScript reads the format of a
// declaration file from its extension, so the ESM entry needs a .d.mts next to the .d.ts.
const declarations = (entry) => ({
  input: `./lib/${entry}.ts`,
  external,
  output: [
    { file: `./build/${entry}.d.ts`, format: "es" },
    { file: `./build/${entry}.d.mts`, format: "es" },
  ],
  plugins: [dts({ tsconfig: "./tsconfig.json" })],
});

export default [...ENTRIES.map(javascript), ...ENTRIES.map(declarations)];
