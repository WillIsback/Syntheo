import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ZoomableImage } from "./zoomable-image";

// Croquis d'origine vu sur place (issue 973) : Ctrl + molette et double clic
// zooment ; la molette seule fait défiler la note, le zoom ne la prend pas.
afterEach(cleanup);

const scaleOf = () =>
  screen.getByRole("img", { name: "croquis" }).style.transform;

describe("image zoomable sur place", () => {
  it("zoome à Ctrl + molette, et laisse la molette seule à la note", () => {
    render(<ZoomableImage src="asset://croquis.png" alt="croquis" />);
    const frame = screen.getByTestId("zoomable-image");
    const plain = fireEvent.wheel(frame, { deltaY: -100 });
    expect(plain).toBe(true);
    expect(scaleOf()).toContain("scale(1)");
    const zoom = fireEvent.wheel(frame, { deltaY: -100, ctrlKey: true });
    expect(zoom).toBe(false);
    expect(scaleOf()).not.toContain("scale(1)");
  });

  it("double clic : zoom ×2, puis retour à la taille d'origine", () => {
    render(<ZoomableImage src="asset://croquis.png" alt="croquis" />);
    const frame = screen.getByTestId("zoomable-image");
    fireEvent.doubleClick(frame, { clientX: 10, clientY: 10 });
    expect(scaleOf()).toContain("scale(2)");
    fireEvent.doubleClick(frame, { clientX: 10, clientY: 10 });
    expect(scaleOf()).toContain("scale(1)");
  });
});
