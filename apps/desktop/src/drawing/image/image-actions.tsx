// Actions posées sur un croquis ou un schéma (spec Dessin § 11.4) : copier
// l'image, l'enregistrer en PNG ou en JPEG. Le PNG lu est la pièce jointe de
// l'image, rendue en thème clair.
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { DotsThree } from "@syntheo/ui/components/icons";
import { Button } from "@syntheo/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@syntheo/ui/components/ui/dropdown-menu";
import { toast } from "@syntheo/ui/components/ui/toast";
import { cn } from "@syntheo/utils";

import { readAttachmentBytes } from "../frame/attachment-io";
import { MENU_FITS_WINDOW } from "../menu-fit";
import {
  copyDrawingImage,
  type ImageFormat,
  imageFileName,
  saveDrawingImage,
} from "./image-export";
import { copyIo, saveIo } from "./image-io";

export function createDrawingImageActions(sessionId: string) {
  return function DrawingImageActions({
    attrs,
    visible,
  }: {
    attrs: Record<string, unknown>;
    visible: boolean;
  }) {
    const { t } = useLingui();
    const [open, setOpen] = useState(false);
    const attachmentId =
      typeof attrs.attachmentId === "string" ? attrs.attachmentId : null;
    if (!attachmentId) return null;
    const isDiagram = typeof attrs.diagramSceneId === "string";
    const read = () => readAttachmentBytes(sessionId, attachmentId);

    function copy() {
      // Sans `await` avant : la copie Web doit partir dans le geste.
      void copyDrawingImage(read, copyIo).then((copied) => {
        if (copied) toast.success(t`Image copied`);
        else toast.error(t`Could not copy the image.`);
      });
    }

    function save(format: ImageFormat) {
      // Même nom que la bascule « Schéma / Croquis » (QA 0.10.0-3).
      const name = imageFileName(
        isDiagram
          ? t({ message: "Diagram", context: "figure view" })
          : t`Sketch`,
      );
      saveDrawingImage({ read, name, format }, saveIo).then(
        (result) => {
          if (result === "saved") toast.success(t`Image saved`);
        },
        (error: unknown) => {
          console.warn("[drawing] image save failed", error);
          toast.error(t`Could not save the image.`);
        },
      );
    }

    return (
      <div
        className={cn(
          "absolute top-2 right-2 z-10 transition-opacity",
          visible || open
            ? "opacity-100"
            : "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
        )}
        contentEditable={false}
      >
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="secondary"
              size="icon"
              className="size-7 shadow-sm"
              aria-label={t`Image actions`}
            >
              <DotsThree className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className={MENU_FITS_WINDOW}
          >
            <DropdownMenuItem onSelect={copy}>{t`Copy image`}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => save("png")}>
              {t`Save as PNG…`}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => save("jpg")}>
              {t`Save as JPEG…`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };
}
