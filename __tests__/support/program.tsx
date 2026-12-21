import { AppKitProvider } from "@handijitcom/app-kit/react";
import { render } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";

const Program = ({
  children,
}: {
  readonly children: ReactNode;
}): ReactElement => (
  <AppKitProvider>
    <main>{children}</main>
  </AppKitProvider>
);

/** Draws a screen as a program does: its words around it, inside the page's landmark. */
const show = (screen: ReactElement): RenderResult =>
  render(screen, { wrapper: Program });

export { show };
