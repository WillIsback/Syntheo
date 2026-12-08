//! Rythme d'envoi d'un fichier dans le flux temps réel (issue 463).
//!
//! Un micro ne peut pas aller plus vite que le temps réel ; un fichier, si.
//! L'envoi accélère tant que le serveur suit (sa transcription finalisée reste
//! à moins de `max_lead` de l'audio envoyé), sans jamais dépasser `max_speed`,
//! et ne descend jamais sous le temps réel : un silence, qui ne produit aucun
//! mot, avance comme pendant une écoute en direct.

use std::time::Duration;

/// Plafond prudent : un serveur sur site partagé ne doit pas être saturé.
pub const DEFAULT_MAX_SPEED: f64 = 4.0;
/// Bien en deçà des 90 s d'audio non finalisé qui déclenchent la reconnexion
/// du listener (`MAX_UNFINALIZED_AUDIO_SAMPLES`).
pub const DEFAULT_MAX_LEAD: Duration = Duration::from_secs(20);
/// Module local : aucun serveur partagé à ménager ; la contre-pression du
/// module et `max_lead` règlent seuls le rythme (issue 824).
pub const LOCAL_MODULE_MAX_SPEED: f64 = f64::INFINITY;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FileStreamPace {
    /// Jamais plus de `max_speed` fois le temps réel.
    pub max_speed: f64,
    /// Avance maximale de l'envoi sur la dernière transcription finalisée.
    pub max_lead: Duration,
}

impl Default for FileStreamPace {
    fn default() -> Self {
        Self {
            max_speed: DEFAULT_MAX_SPEED,
            max_lead: DEFAULT_MAX_LEAD,
        }
    }
}

impl FileStreamPace {
    /// Rythme vers le module « Sur ce poste » : sans plafond de vitesse.
    pub fn for_local_module() -> Self {
        Self {
            max_speed: LOCAL_MODULE_MAX_SPEED,
            max_lead: DEFAULT_MAX_LEAD,
        }
    }

    /// Rythme d'une écoute en direct : le repli quand le serveur refuse
    /// l'accélération.
    pub fn realtime(self) -> Self {
        Self {
            max_speed: 1.0,
            ..self
        }
    }

    /// Rythme après une tentative sans aucun mot nouveau : le serveur refuse
    /// peut-être l'accélération, l'envoi repasse au temps réel. Le module
    /// local (vitesse sans plafond) ne refuse rien : son rythme est gardé.
    pub fn after_attempt_without_progress(self) -> Self {
        if self.is_accelerated() && self.max_speed.is_finite() {
            self.realtime()
        } else {
            self
        }
    }

    pub fn is_accelerated(&self) -> bool {
        self.max_speed > 1.0
    }

    /// Position (en échantillons) que l'envoi peut atteindre `elapsed` après le
    /// début de la connexion, partie de `start`. `transcribed` est la fin de la
    /// dernière transcription finalisée.
    pub(super) fn allowed_position(
        &self,
        start: usize,
        elapsed: Duration,
        transcribed: usize,
        sample_rate: u32,
    ) -> usize {
        let realtime = start + samples_for(elapsed.as_secs_f64(), sample_rate);
        // Vitesse infinie (module local) : seule l'avance borne l'envoi. Le
        // produit avec l'infini n'est pas un nombre de secondes utilisable.
        let fast = if self.max_speed.is_finite() {
            start + samples_for(elapsed.as_secs_f64() * self.max_speed, sample_rate)
        } else {
            usize::MAX
        };
        let lead = transcribed.max(start) + samples_for(self.max_lead.as_secs_f64(), sample_rate);
        realtime.max(fast.min(lead))
    }
}

/// Où reprendre après une coupure : un peu avant la fin de la dernière
/// transcription finalisée (le moteur écarte les mots déjà livrés), sans
/// rejouer plus de `max_replay` échantillons ni dépasser l'audio déjà envoyé.
pub(super) fn resume_position(
    transcribed: usize,
    sent: usize,
    overlap: usize,
    max_replay: usize,
) -> usize {
    transcribed
        .saturating_sub(overlap)
        .max(sent.saturating_sub(max_replay))
        .min(sent)
}

/// Attente avant une nouvelle tentative : 1, 2, 4… fois `base`, plafonnée.
pub(super) fn retry_delay(failures: u32, base: Duration, max: Duration) -> Duration {
    let factor = 1u32 << failures.saturating_sub(1).min(16);
    base.saturating_mul(factor).min(max)
}

pub(super) fn samples_for(secs: f64, sample_rate: u32) -> usize {
    if !secs.is_finite() || secs <= 0.0 {
        return 0;
    }
    (secs * f64::from(sample_rate)) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 16_000;

    // Story 13 (issue 824) : vers le module local, pas de plafond de vitesse ;
    // seule l'avance sur la transcription finalisée borne l'envoi.
    #[test]
    fn local_module_is_not_capped_at_four_times_real_time() {
        let pace = FileStreamPace::for_local_module();
        // La transcription suit : 30 s finalisées après 1 s.
        let allowed = pace.allowed_position(0, Duration::from_secs(1), 30 * RATE as usize, RATE);
        assert!(allowed > 4 * RATE as usize, "{allowed}");
        assert_eq!(allowed, (30 + 20) * RATE as usize);
    }

    // Relecture de l'issue 824 : une coupure sans progrès ne ramène pas le
    // module local au temps réel ; le repli vise un serveur qui refuse
    // l'accélération.
    #[test]
    fn a_failed_attempt_keeps_the_local_module_uncapped() {
        let local = FileStreamPace::for_local_module();
        assert_eq!(local.after_attempt_without_progress(), local);
        assert_eq!(
            FileStreamPace::default().after_attempt_without_progress(),
            FileStreamPace::default().realtime()
        );
    }

    #[test]
    fn local_module_still_respects_max_lead() {
        let pace = FileStreamPace::for_local_module();
        // Finalisation bloquée à 0 : jamais plus de 20 s d'avance.
        let allowed = pace.allowed_position(0, Duration::from_secs(5), 0, RATE);
        assert_eq!(allowed, DEFAULT_MAX_LEAD.as_secs() as usize * RATE as usize);
        // Au tout début (0 s écoulée), l'avance permise est déjà là.
        assert_eq!(
            pace.allowed_position(0, Duration::ZERO, 0, RATE),
            DEFAULT_MAX_LEAD.as_secs() as usize * RATE as usize
        );
    }

    #[test]
    fn sends_faster_than_realtime_while_the_server_keeps_up() {
        let pace = FileStreamPace::default();
        let allowed = pace.allowed_position(0, Duration::from_secs(2), 6 * RATE as usize, RATE);
        assert_eq!(allowed, 8 * RATE as usize, "4x for 2 s");
    }

    #[test]
    fn lead_over_the_transcript_caps_the_acceleration() {
        let pace = FileStreamPace::default();
        let allowed = pace.allowed_position(0, Duration::from_secs(10), RATE as usize, RATE);
        assert_eq!(allowed, 21 * RATE as usize, "transcript at 1 s + 20 s lead");
    }

    #[test]
    fn never_slower_than_realtime_even_without_words() {
        let pace = FileStreamPace::default();
        let allowed = pace.allowed_position(0, Duration::from_secs(60), 0, RATE);
        assert_eq!(allowed, 60 * RATE as usize);
    }

    #[test]
    fn realtime_fallback_stays_at_realtime() {
        let pace = FileStreamPace::default().realtime();
        assert!(!pace.is_accelerated());
        let allowed = pace.allowed_position(
            RATE as usize,
            Duration::from_secs(3),
            100 * RATE as usize,
            RATE,
        );
        assert_eq!(allowed, 4 * RATE as usize);
    }

    #[test]
    fn resume_replays_a_little_before_the_transcript_end() {
        assert_eq!(resume_position(10_000, 50_000, 1_000, 30_000), 20_000);
        assert_eq!(resume_position(40_000, 50_000, 1_000, 30_000), 39_000);
        assert_eq!(resume_position(0, 0, 1_000, 30_000), 0);
        assert_eq!(resume_position(60_000, 50_000, 1_000, 30_000), 50_000);
    }

    #[test]
    fn retry_delay_doubles_and_is_capped() {
        let base = Duration::from_secs(1);
        let max = Duration::from_secs(8);
        assert_eq!(retry_delay(1, base, max), Duration::from_secs(1));
        assert_eq!(retry_delay(2, base, max), Duration::from_secs(2));
        assert_eq!(retry_delay(3, base, max), Duration::from_secs(4));
        assert_eq!(retry_delay(9, base, max), max);
    }
}
