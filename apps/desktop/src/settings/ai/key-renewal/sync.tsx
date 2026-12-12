import { useQueryClient } from "@tanstack/react-query";

import { useMountEffect } from "@syntheo/ui/hooks/use-mount-effect";

import { startKeyRenewal } from "./service";

// Fenêtre principale seulement : deux fenêtres créeraient deux clés.
export function ServerKeyRenewalSync() {
  const queryClient = useQueryClient();
  useMountEffect(() =>
    startKeyRenewal({
      onSaved: (type) => {
        void queryClient.invalidateQueries({
          queryKey: ["ai-provider-api-keys", type],
        });
      },
    }),
  );
  return null;
}
