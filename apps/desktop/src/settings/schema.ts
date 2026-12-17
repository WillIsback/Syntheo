export const SETTING_DEFINITIONS = {
  intelligence_disabled: {
    type: "boolean",
    path: ["ai", "intelligence_disabled"],
    default: false as boolean,
  },
  dictation_live_preview: {
    type: "boolean",
    path: ["dictation", "live_preview"],
    default: false as boolean,
  },
  dictation_enabled: {
    type: "boolean",
    path: ["dictation", "enabled"],
    default: false as boolean,
  },
  dictation_shortcut: {
    type: "string",
    path: ["dictation", "shortcut"],
    default: "Control+Alt+Space" as string,
  },
  dictation_hands_free: {
    type: "boolean",
    path: ["dictation", "hands_free"],
    default: false as boolean,
  },
  export_directory: {
    type: "string",
    path: ["general", "export_directory"],
    default: "" as string,
  },
  autostart: {
    type: "boolean",
    path: ["general", "autostart"],
    default: false as boolean,
  },
  // Mise à jour intégrée (issue 593) : vérification au démarrage. Un poste
  // géré peut la désactiver (managed_settings, clé automatic_updates à false).
  automatic_updates: {
    type: "boolean",
    path: ["general", "automatic_updates"],
    default: true as boolean,
  },
  // Bêta (issue 671) : mesure de la reprise d'une synthèse, désactivée par
  // défaut. Un poste géré peut la couper (managed_settings, clés
  // measurement_enabled et calibration_enabled à false).
  measurement_enabled: {
    type: "boolean",
    path: ["beta", "measurement_enabled"],
    default: false as boolean,
  },
  calibration_enabled: {
    type: "boolean",
    path: ["beta", "calibration_enabled"],
    default: false as boolean,
  },
  auto_stop_meetings: {
    type: "boolean",
    path: ["general", "auto_stop_meetings"],
    default: true as boolean,
  },
  primary_recording_device: {
    type: "string",
    path: ["general", "primary_recording_device"],
    synced: true,
    default: "" as string,
  },
  floating_bar_enabled: {
    type: "boolean",
    path: ["general", "floating_bar_enabled"],
    default: true as boolean,
  },
  floating_bar_opacity: {
    type: "number",
    path: ["general", "floating_bar_opacity"],
    default: 0.78 as number,
  },
  live_caption_opacity: {
    type: "number",
    path: ["general", "live_caption_opacity"],
    default: 0.3 as number,
  },
  live_caption_width: {
    type: "number",
    path: ["general", "live_caption_width"],
    default: 440 as number,
  },
  live_caption_line_count: {
    type: "number",
    path: ["general", "live_caption_line_count"],
    default: 1 as number,
  },
  live_caption_position: {
    type: "string",
    path: ["general", "live_caption_position"],
    default: "topCenter" as string,
  },
  live_caption_minimized: {
    type: "boolean",
    path: ["general", "live_caption_minimized"],
    default: true as boolean,
  },
  show_app_in_dock: {
    type: "boolean",
    path: ["general", "show_app_in_dock"],
    default: true as boolean,
  },
  show_tray_icon: {
    type: "boolean",
    path: ["general", "show_tray_icon"],
    default: true as boolean,
  },
  use_24_hour_time: {
    type: "boolean",
    path: ["general", "use_24_hour_time"],
    synced: true,
    default: false as boolean,
  },
  theme: {
    type: "string",
    path: ["general", "theme"],
    default: "system" as string,
    synced: true,
  },
  // Palette de couleurs (Paramètres › Apparence) : « cha » 緑茶 Thé vert,
  // « fuji » 藤 Glycine, « enji » 臙脂 Laque et encre. Indépendante du thème
  // clair / sombre ; une valeur absente ou inconnue retombe sur Thé vert.
  palette: {
    type: "string",
    path: ["general", "palette"],
    default: "cha" as string,
    synced: true,
  },
  // Mode Dessin (spec § 9.2 et § 9.8) : style des schémas mis au propre
  // (« diagramme » par défaut, « tableau ») et police des libellés du style
  // Tableau (« kalam » par défaut, « geist »). Valeur inconnue : le défaut.
  diagram_style: {
    type: "string",
    path: ["general", "diagram_style"],
    default: "diagramme" as string,
    synced: true,
  },
  diagram_tableau_font: {
    type: "string",
    path: ["general", "diagram_tableau_font"],
    default: "kalam" as string,
    synced: true,
  },
  // Synthèse : colorer en vert (user-ink), dans le compte rendu, les phrases
  // qui viennent des notes de l'utilisateur. Désactivé, les notes s'affichent
  // dans un bloc séparé sous le compte rendu.
  color_notes_in_summary: {
    type: "boolean",
    path: ["general", "color_notes_in_summary"],
    default: true as boolean,
  },
  sidebar_show_folder: {
    type: "boolean",
    path: ["general", "sidebar_show_folder"],
    default: true as boolean,
    synced: true,
  },
  sidebar_show_tags: {
    type: "boolean",
    path: ["general", "sidebar_show_tags"],
    default: false as boolean,
    synced: true,
  },
  save_recordings: {
    type: "boolean",
    path: ["general", "save_recordings"],
    default: true as boolean,
  },
  audio_retention: {
    type: "string",
    path: ["general", "audio_retention"],
    default: "forever" as string,
  },
  remember_speakers: {
    type: "boolean",
    path: ["general", "remember_speakers"],
    default: true as boolean,
  },
  microphone_device: {
    type: "string",
    path: ["general", "microphone_device"],
    default: "" as string,
  },
  // Sortie capturée comme son système (issue 450) ; vide : sortie par défaut.
  speaker_device: {
    type: "string",
    path: ["general", "speaker_device"],
    default: "" as string,
  },
  notification_disabled: {
    type: "boolean",
    path: ["notification", "disabled"],
    default: false as boolean,
  },
  notification_detect: {
    type: "boolean",
    path: ["notification", "detect"],
    // Off by default: the "Are you in a meeting?" prompt felt invasive (issue 349).
    default: false as boolean,
  },
  notification_summary_complete: {
    type: "boolean",
    path: ["notification", "summary_complete"],
    default: true as boolean,
  },
  notification_cloudsync_complete: {
    type: "boolean",
    path: ["notification", "cloudsync_complete"],
    default: true as boolean,
  },
  notification_recording: {
    type: "boolean",
    path: ["notification", "recording"],
    default: true as boolean,
  },
  notification_completion_sound: {
    type: "boolean",
    path: ["notification", "completion_sound"],
    default: true as boolean,
  },
  notification_completion_sound_name: {
    type: "string",
    path: ["notification", "completion_sound_name"],
    default: "ready" as string,
  },
  respect_dnd: {
    type: "boolean",
    path: ["notification", "respect_dnd"],
    default: false as boolean,
  },
  notification_bounce: {
    type: "boolean",
    path: ["notification", "bounce"],
    default: true as boolean,
  },
  // Retained so the general setting can honor existing per-event preferences.
  notification_bounce_summary: {
    type: "boolean",
    path: ["notification", "bounce_summary"],
    default: true as boolean,
  },
  notification_bounce_transcript: {
    type: "boolean",
    path: ["notification", "bounce_transcript"],
    default: true as boolean,
  },
  lock_app: {
    type: "boolean",
    path: ["general", "lock_app"],
    default: false as boolean,
  },
  consent_auto_send_chat: {
    type: "boolean",
    path: ["general", "consent_auto_send_chat"],
    default: false as boolean,
  },
  capture_meeting_chat: {
    type: "boolean",
    path: ["general", "capture_meeting_chat"],
    default: false as boolean,
  },
  capture_shared_screens: {
    type: "boolean",
    path: ["general", "capture_shared_screens"],
    default: false as boolean,
  },
  capture_reminder_enabled: {
    type: "boolean",
    path: ["general", "capture_reminder_enabled"],
    default: true as boolean,
  },
  // Adresses HTTP clair hors de ce poste confirmées par l'utilisateur
  // (issue 665) : liste JSON, une confirmation par adresse, une seule fois.
  cleartext_http_confirmed: {
    type: "string",
    path: ["general", "cleartext_http_confirmed"],
    default: "[]" as string,
  },
  cloud_sync_enabled: {
    type: "boolean",
    path: ["general", "cloud_sync_enabled"],
    default: true as boolean,
  },
  ai_language: {
    type: "string",
    path: ["language", "ai_language"],
    default: "fr" as string,
  },
  // Langue de l'interface, distincte de la langue de transcription :
  // « auto » (langue du système), « fr » ou « en » (issue 549).
  ui_language: {
    type: "string",
    path: ["language", "ui_language"],
    default: "auto" as string,
  },
  spoken_languages: {
    type: "string",
    path: ["language", "spoken_languages"],
    default: "[]" as string,
  },
  summary_use_main_language: {
    type: "boolean",
    path: ["language", "summary_use_main_language"],
    default: false as boolean,
  },
  personalization_dictionary_terms: {
    type: "string",
    path: ["personalization", "dictionary_terms"],
    default: "[]" as string,
  },
  custom_summary_instructions: {
    type: "string",
    path: ["personalization", "custom_summary_instructions"],
    default: "" as string,
  },
  custom_summary_instructions_token_aware: {
    type: "boolean",
    path: ["personalization", "custom_summary_instructions_token_aware"],
    default: false as boolean,
  },
  auto_summary_prompt: {
    type: "string",
    path: ["ai", "auto_summary_prompt"],
    default: "" as string,
  },
  ignored_platforms: {
    type: "string",
    path: ["notification", "ignored_platforms"],
    default: "[]" as string,
  },
  included_platforms: {
    type: "string",
    path: ["notification", "included_platforms"],
    default: "[]" as string,
  },
  mic_active_threshold: {
    type: "number",
    path: ["notification", "mic_active_threshold"],
    default: 15 as number,
  },
  current_llm_provider: {
    type: "string",
    path: ["ai", "current_llm_provider"],
  },
  current_llm_model: {
    type: "string",
    path: ["ai", "current_llm_model"],
  },
  current_llm_reasoning_effort: {
    type: "string",
    path: ["ai", "current_llm_reasoning_effort"],
    default: "default" as string,
  },
  // « Le modèle lit les images » (issue 754) : par adresse de serveur et
  // modèle, le choix (Automatique, Oui, Non) et le résultat de la détection.
  // JSON, voir settings/ai/shared/image-input.ts.
  llm_image_input: {
    type: "string",
    path: ["ai", "llm_image_input"],
    default: "{}" as string,
  },
  current_stt_provider: {
    type: "string",
    path: ["ai", "current_stt_provider"],
  },
  // Source « Sur ce poste » (issue 685) : le module syntheo-speech, à la
  // place du serveur ; sans effet si le module manque ou si l'organisation
  // l'interdit.
  stt_on_device: {
    type: "boolean",
    path: ["ai", "stt_on_device"],
    default: false as boolean,
  },
  current_stt_model: {
    type: "string",
    path: ["ai", "current_stt_model"],
  },
  timezone: {
    type: "string",
    path: ["general", "timezone"],
  },
  selected_template_id: {
    type: "string",
    path: ["general", "selected_template_id"],
  },
  default_meeting_share_access: {
    type: "string",
    path: ["general", "default_meeting_share_access"],
    default: "me" as string,
    synced: true,
  },
  automation_draft_template: {
    type: "string",
    path: ["automations", "draft_template"],
    default: "" as string,
  },
  automation_workflows: {
    type: "string",
    path: ["automations", "workflows"],
    default: "[]" as string,
  },
  automation_markdown_export_enabled: {
    type: "boolean",
    path: ["automations", "markdown_export_enabled"],
    default: false as boolean,
  },
  automation_markdown_export_directory: {
    type: "string",
    path: ["automations", "markdown_export_directory"],
    default: "" as string,
  },
  automation_markdown_export_last_run: {
    type: "string",
    path: ["automations", "markdown_export_last_run"],
    default: "" as string,
  },
  automation_markdown_export_files: {
    type: "string",
    path: ["automations", "markdown_export_files"],
    default: "" as string,
  },
  // Commandes confirmées au premier lancement (étape « Lancer une
  // commande »), mémorisées par commande exacte ; propres à cet appareil.
  automation_approved_commands: {
    type: "string",
    path: ["automations", "approved_commands"],
    default: "[]" as string,
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;

// Keys marked `synced` persist to the E2EE-replicated synced_preferences table
// instead of the device-local app_settings table.
export const SYNCED_SETTING_KEYS: ReadonlySet<SettingKey> = new Set(
  (Object.keys(SETTING_DEFINITIONS) as SettingKey[]).filter(
    (key) => "synced" in SETTING_DEFINITIONS[key],
  ),
);

type SettingTypeMap = {
  boolean: boolean;
  number: number;
  string: string;
};

export type SettingValue<K extends SettingKey> =
  SettingTypeMap[(typeof SETTING_DEFINITIONS)[K]["type"]];

export type SettingValues = {
  [K in SettingKey]?: SettingValue<K>;
};
