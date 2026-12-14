import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/poppins/700.css";
import "@fontsource/poppins/800.css";
import App from "./App";
import "./styles.css";

function setupScrollChaining(): void {
  const verticalScrollable = (element: HTMLElement): boolean => {
    const style = window.getComputedStyle(element);
    return (
      (style.overflowY === "auto" || style.overflowY === "scroll")
      && element.scrollHeight > element.clientHeight + 1
    );
  };

  const canMove = (element: HTMLElement, deltaY: number): boolean =>
    deltaY < 0
      ? element.scrollTop > 0
      : element.scrollTop + element.clientHeight < element.scrollHeight - 1;

  document.addEventListener("wheel", (event) => {
    if (event.deltaY === 0 || !(event.target instanceof HTMLElement)) return;

    const page = document.scrollingElement;
    let current: HTMLElement | null = event.target;

    while (current && current !== page) {
      if (verticalScrollable(current)) {
        if (canMove(current, event.deltaY)) return;
      }
      current = current.parentElement;
    }

    if (page instanceof HTMLElement && canMove(page, event.deltaY)) {
      event.preventDefault();
      page.scrollBy({ top: event.deltaY, behavior: "auto" });
    }
  }, { passive: false });
}

setupScrollChaining();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
