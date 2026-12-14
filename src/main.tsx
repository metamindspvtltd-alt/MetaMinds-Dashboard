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

  const atEdge = (element: HTMLElement, deltaY: number): boolean =>
    deltaY < 0
      ? element.scrollTop <= 0
      : element.scrollTop + element.clientHeight >= element.scrollHeight - 1;

  const canMove = (element: HTMLElement, deltaY: number): boolean =>
    deltaY < 0
      ? element.scrollTop > 0
      : element.scrollTop + element.clientHeight < element.scrollHeight - 1;

  document.addEventListener("wheel", (event) => {
    if (event.deltaY === 0 || !(event.target instanceof HTMLElement)) return;

    let current: HTMLElement | null = event.target;
    let reachedScrollableEdge = false;

    while (current) {
      if (verticalScrollable(current)) {
        if (!atEdge(current, event.deltaY)) return;
        reachedScrollableEdge = true;
      }
      current = current.parentElement;
    }

    if (!reachedScrollableEdge) return;

    current = event.target.parentElement;
    while (current) {
      if (verticalScrollable(current) && canMove(current, event.deltaY)) {
        event.preventDefault();
        current.scrollBy({ top: event.deltaY, behavior: "auto" });
        return;
      }
      current = current.parentElement;
    }

    const page = document.scrollingElement;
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
