import { i18n } from "@lingui/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FileUploadError } from "@syntheo/editor/plugins";

import { fileUploadErrorMessage } from "./file-upload-error";

import { messages as frMessages } from "~/i18n/locales/fr/messages";

// Issue 871 : l'échec d'ajout d'une image collée ou déposée s'affichait en
// anglais (« Attachments must be smaller than 4 MB »), sans dire que c'est
// l'image qui n'a pas été ajoutée.
const image = new File([], "capture.png", { type: "image/png" });
const pdf = new File([], "compte-rendu.pdf", { type: "application/pdf" });
const error = (reason: FileUploadError["reason"]) =>
  new FileUploadError(reason, "technical");

describe("message d'échec d'ajout d'une pièce jointe", () => {
  describe("en français", () => {
    beforeEach(() => {
      i18n.load("fr", frMessages);
      i18n.activate("fr");
    });
    afterEach(() => i18n.activate("en"));

    it("dit que l'image n'a pas été ajoutée, et pourquoi", () => {
      expect(fileUploadErrorMessage(error("too_large"), image)).toBe(
        "Image non ajoutée : elle dépasse 4 Mo.",
      );
      expect(fileUploadErrorMessage(error("unreadable"), image)).toBe(
        "Image non ajoutée : elle n'a pas pu être lue.",
      );
      expect(fileUploadErrorMessage(error("unsupported_type"), image)).toBe(
        "Image non ajoutée : ce format d'image n'est pas pris en charge.",
      );
    });

    it("n'affiche jamais un message technique en anglais", () => {
      expect(
        fileUploadErrorMessage(
          new Error("attachment save failed: EACCES"),
          image,
        ),
      ).toBe("Image non ajoutée.");
      expect(fileUploadErrorMessage("boom")).toBe("Image non ajoutée.");
    });

    it("parle de pièce jointe pour un fichier qui n'est pas une image", () => {
      expect(fileUploadErrorMessage(error("too_large"), pdf)).toBe(
        "Pièce jointe non ajoutée : elle dépasse 4 Mo.",
      );
      expect(fileUploadErrorMessage(new Error("x"), pdf)).toBe(
        "Pièce jointe non ajoutée.",
      );
    });
  });

  it("reste en anglais dans l'interface anglaise", () => {
    expect(fileUploadErrorMessage(error("too_large"), image)).toBe(
      "Image not added: it is larger than 4 MB.",
    );
  });
});
