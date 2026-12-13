use std::collections::HashMap;

use crate::{ChannelProfile, Segment, SegmentKey};

#[derive(Debug, Clone, Default)]
pub struct SpeakerLabelContext {
    pub self_human_id: Option<String>,
    pub human_name_by_id: HashMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct SpeakerLabeler {
    unknown_speaker_map: HashMap<SegmentKey, usize>,
    next_index: usize,
    max_unknown_speaker_number: Option<usize>,
}

impl SpeakerLabeler {
    pub fn new() -> Self {
        Self {
            unknown_speaker_map: HashMap::new(),
            next_index: 1,
            max_unknown_speaker_number: None,
        }
    }

    pub fn with_max_unknown_speaker_number(mut self, max: Option<usize>) -> Self {
        self.max_unknown_speaker_number = max;
        self
    }

    pub fn from_segments(
        segments: &[Segment],
        ctx: Option<&SpeakerLabelContext>,
        max_unknown_speaker_number: Option<usize>,
    ) -> Self {
        let mut labeler = Self::new().with_max_unknown_speaker_number(max_unknown_speaker_number);
        for segment in segments {
            if !segment.key.is_known_speaker(ctx) {
                labeler.unknown_speaker_number(&segment.key);
            }
        }
        labeler
    }

    pub fn label_for(&mut self, key: &SegmentKey, ctx: Option<&SpeakerLabelContext>) -> String {
        render_speaker_label(key, ctx, Some(self))
    }

    pub fn unknown_speaker_number(&mut self, key: &SegmentKey) -> usize {
        if let Some(existing) = self.unknown_speaker_map.get(key) {
            return *existing;
        }

        let next = self
            .max_unknown_speaker_number
            .map(|max| self.next_index.min(max))
            .unwrap_or(self.next_index);
        self.unknown_speaker_map.insert(key.clone(), next);
        self.next_index += 1;
        next
    }
}

impl SegmentKey {
    pub fn is_known_speaker(&self, ctx: Option<&SpeakerLabelContext>) -> bool {
        if self.speaker_human_id.is_some() {
            return true;
        }

        matches!(
            ctx,
            Some(SpeakerLabelContext {
                self_human_id: Some(_),
                ..
            }) if self.channel == ChannelProfile::DirectMic
        )
    }
}

pub fn render_speaker_label(
    key: &SegmentKey,
    ctx: Option<&SpeakerLabelContext>,
    mut labeler: Option<&mut SpeakerLabeler>,
) -> String {
    // Un humain sans nom n'est jamais affiché par son identifiant (issues 819
    // et 937) : « You » s'il s'agit de soi, sinon le libellé générique.
    if let Some(ctx) = ctx {
        if let Some(human_id) = key.speaker_human_id.as_ref() {
            if let Some(name) = ctx
                .human_name_by_id
                .get(human_id)
                .filter(|name| !name.trim().is_empty())
            {
                return name.clone();
            }
            if ctx.self_human_id.as_ref() == Some(human_id) {
                return "You".to_string();
            }
        }

        if key.channel == ChannelProfile::DirectMic
            && key.speaker_human_id.is_none()
            && let Some(self_human_id) = ctx.self_human_id.as_ref()
        {
            if let Some(name) = ctx.human_name_by_id.get(self_human_id) {
                return name.clone();
            }
            return "You".to_string();
        }
    }

    if let Some(labeler) = labeler.as_mut() {
        return format!("Speaker {}", labeler.unknown_speaker_number(key));
    }

    let channel_label = match key.channel {
        ChannelProfile::DirectMic => "A",
        ChannelProfile::RemoteParty => "B",
        ChannelProfile::MixedCapture => "C",
    };

    match key.speaker_index {
        Some(index) => format!("Speaker {}", index + 1),
        None => format!("Speaker {channel_label}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ChannelProfile;

    fn direct_mic_key() -> SegmentKey {
        SegmentKey {
            channel: ChannelProfile::DirectMic,
            speaker_index: None,
            speaker_human_id: None,
        }
    }

    #[test]
    fn renders_direct_mic_as_you_when_self_exists_without_name() {
        let ctx = SpeakerLabelContext {
            self_human_id: Some("self".to_string()),
            human_name_by_id: HashMap::new(),
        };

        assert_eq!(
            render_speaker_label(&direct_mic_key(), Some(&ctx), None),
            "You"
        );
    }

    #[test]
    fn preserves_unknown_speaker_numbers_across_calls() {
        let mut labeler = SpeakerLabeler::new();
        let a = SegmentKey {
            channel: ChannelProfile::DirectMic,
            speaker_index: Some(7),
            speaker_human_id: None,
        };
        let b = SegmentKey {
            channel: ChannelProfile::RemoteParty,
            speaker_index: Some(9),
            speaker_human_id: None,
        };

        assert_eq!(labeler.label_for(&a, None), "Speaker 1");
        assert_eq!(labeler.label_for(&b, None), "Speaker 2");
        assert_eq!(labeler.label_for(&a, None), "Speaker 1");
    }

    #[test]
    fn caps_unknown_speaker_numbers() {
        let mut labeler = SpeakerLabeler::new().with_max_unknown_speaker_number(Some(2));
        let a = SegmentKey {
            channel: ChannelProfile::DirectMic,
            speaker_index: Some(0),
            speaker_human_id: None,
        };
        let b = SegmentKey {
            channel: ChannelProfile::RemoteParty,
            speaker_index: Some(1),
            speaker_human_id: None,
        };
        let c = SegmentKey {
            channel: ChannelProfile::RemoteParty,
            speaker_index: Some(2),
            speaker_human_id: None,
        };

        assert_eq!(labeler.label_for(&a, None), "Speaker 1");
        assert_eq!(labeler.label_for(&b, None), "Speaker 2");
        assert_eq!(labeler.label_for(&c, None), "Speaker 2");
    }

    #[test]
    fn treats_direct_mic_with_provider_speaker_as_self() {
        let ctx = SpeakerLabelContext {
            self_human_id: Some("self".to_string()),
            human_name_by_id: HashMap::new(),
        };
        let key = SegmentKey {
            channel: ChannelProfile::DirectMic,
            speaker_index: Some(2),
            speaker_human_id: None,
        };

        assert!(key.is_known_speaker(Some(&ctx)));
        assert_eq!(render_speaker_label(&key, Some(&ctx), None), "You");
    }

    // Issues 819 et 937 : un humain sans nom (absent de `human_name_by_id`,
    // filtré par `name <> ''`) s'affichait par son identifiant (UUID).
    #[test]
    fn never_renders_an_unnamed_human_id() {
        let remote_id = "0b5c6a52-8f7e-4d1c-9a3e-2f1d4c5b6a70";
        let ctx = SpeakerLabelContext {
            self_human_id: Some("self".to_string()),
            human_name_by_id: HashMap::new(),
        };
        let remote = SegmentKey {
            channel: ChannelProfile::RemoteParty,
            speaker_index: Some(0),
            speaker_human_id: Some(remote_id.to_string()),
        };
        let mut labeler = SpeakerLabeler::new();

        assert_eq!(
            render_speaker_label(&remote, Some(&ctx), Some(&mut labeler)),
            "Speaker 1"
        );
        assert_eq!(render_speaker_label(&remote, Some(&ctx), None), "Speaker 1");
        assert_eq!(render_speaker_label(&remote, None, None), "Speaker 1");

        let unnamed_self = SegmentKey {
            channel: ChannelProfile::RemoteParty,
            speaker_index: None,
            speaker_human_id: Some("self".to_string()),
        };
        assert_eq!(render_speaker_label(&unnamed_self, Some(&ctx), None), "You");

        // Micro attribué à un autre humain sans nom : pas « You ».
        let mic_other = SegmentKey {
            channel: ChannelProfile::DirectMic,
            speaker_index: None,
            speaker_human_id: Some(remote_id.to_string()),
        };
        assert_eq!(
            render_speaker_label(&mic_other, Some(&ctx), None),
            "Speaker A"
        );
    }
}
