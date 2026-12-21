import { library, patterns } from "@handijitcom/config/eslint";

// One layer per entry (section 21): where its code runs decides what it may import, and
// scripts/verify-build.mjs checks the same on the built files.
const PURE_FILES = [
  "lib/index.ts",
  "lib/constants/**/*.ts",
  "lib/core/**/*.ts",
  "lib/helpers/**/*.ts",
  "lib/modules/**/*.ts",
  "lib/types/**/*.ts",
];

// One entry reaches another by its published name, never by a relative path.
const OTHER_ENTRIES = {
  group: [
    "../sqlite",
    "../sqlite/*",
    "../react",
    "../react/*",
    "../testing",
    "../testing/*",
    "../constants/*",
    "../core/*",
    "../helpers/*",
    "../modules/*",
    "../types/*",
    "../index",
  ],
  message:
    "Import another entry by its published name: @handijitcom/domain-stock or @handijitcom/domain-stock/<entry>.",
};

const NO_ELECTRON = {
  ...patterns.electron,
  message:
    "The package never imports Electron: the program opens the file and passes the connection in.",
};

const NO_REACT = {
  regex: "^react(-dom)?(/.*)?$",
  message: "Only the react entry carries React.",
};

const NO_UI = {
  group: [
    "@handijitcom/ui",
    "@handijitcom/ui/*",
    "@handijitcom/app-kit",
    "@handijitcom/app-kit/*",
  ],
  message: "Only the react entry carries components.",
};

export default [
  ...library({
    rootDir: import.meta.dirname,
    react: ["lib/react/**/*.{ts,tsx}"],
    layers: {
      // The pure entry loads in every process: main, the data process, a preload and a page.
      index: {
        environment: "shared",
        files: PURE_FILES,
        zod: "forbid",
        restrict: [
          {
            group: [
              "@handijitcom/domain-stock",
              "@handijitcom/domain-stock/*",
              "../sqlite",
              "../sqlite/*",
              "../react",
              "../react/*",
              "../testing",
              "../testing/*",
            ],
            message:
              "The pure entry stands alone; it depends on no other entry.",
          },
          NO_ELECTRON,
          NO_REACT,
          NO_UI,
        ],
      },
      // The data process (Electron's utility process, or Node in a test): node:sqlite.
      sqlite: {
        environment: "main",
        zod: "forbid",
        restrict: [OTHER_ENTRIES, NO_ELECTRON, NO_REACT, NO_UI],
      },
      // The card's stock screens, in the program's window.
      react: { environment: "renderer", restrict: [OTHER_ENTRIES] },
      // Tests of a program or a package that builds on the ledger: the invariant checker.
      testing: {
        environment: "main",
        zod: "forbid",
        restrict: [OTHER_ENTRIES, NO_ELECTRON, NO_REACT, NO_UI],
      },
    },
  }),
  {
    files: ["scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },
];
