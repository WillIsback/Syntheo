import { useLingui } from "@lingui/react/macro";

import type { Profile, Refusal } from "@syntheo/plugin-transcription";

// Libellés de « Sur ce poste » : profils mesurés et raisons de refus de la
// vérification du poste.

export function useLabels() {
  const { t } = useLingui();
  const profile: Record<Profile, string> = {
    two_streams_diarized: t`microphone and system audio, with speakers`,
    two_streams: t`microphone and system audio, without speakers`,
    one_stream_diarized: t`microphone only, with speakers: the computer's sound (remote participants) is not transcribed`,
    one_stream: t`microphone only, without speakers: the computer's sound (remote participants) is not transcribed`,
  };
  const refusal: Record<Refusal, string> = {
    no_avx2: t`the processor lacks AVX2 instructions`,
    not_enough_memory: t`not enough free memory (1.5 GB needed)`,
    not_enough_disk: t`not enough free disk space (2 GB needed)`,
    disk_unknown: t`the data disk could not be checked`,
    too_slow: t`the processor is too slow for live transcription`,
  };
  return { profile, refusal };
}
