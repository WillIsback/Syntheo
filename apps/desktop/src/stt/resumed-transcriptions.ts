import { liveQueryClient } from "~/db";
import { AGENT_IMPORT_INTERRUPTED_MESSAGE } from "~/session/transcription-failure";

// Issue 817 : après un rechargement de l'interface, la transcription d'un
// import d'agent est reprise par BatchTranscriptionRecovery, mais sa tâche
// est portée par le worker d'import. Ce registre, propre au chargement de
// l'interface, transmet au worker l'issue de la reprise, dans quelque ordre
// qu'arrivent la reprise et l'adoption de la tâche.

// La liste du natif arrive en moins d'une seconde, et une reprise listée
// démarre dès que sa note et sa connexion sont lues. Au-delà de ce délai pour
// l'une ou l'autre étape, rien ne sera repris (reprise démontée avant de
// démarrer, réunion supprimée entre-temps, liste en échec non signalée).
const LISTING_TIMEOUT_MS = 60_000;
const START_TIMEOUT_MS = 60_000;

type Outcome = { error: unknown } | null;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const listing = deferred<ReadonlySet<string>>();
const outcomes = new Map<string, ReturnType<typeof deferred<Outcome>>>();
const starts = new Map<string, ReturnType<typeof deferred<void>>>();

function entryOf<T>(
  entries: Map<string, ReturnType<typeof deferred<T>>>,
  sessionId: string,
) {
  let entry = entries.get(sessionId);
  if (!entry) {
    entry = deferred<T>();
    entries.set(sessionId, entry);
  }
  return entry;
}

const outcomeOf = (sessionId: string) => entryOf(outcomes, sessionId);

/** Résout la valeur, ou `fallback` passé `ms` millisecondes. */
async function within<T>(promise: Promise<T>, ms: number, fallback: T) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((done) => {
      timer = setTimeout(() => done(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Sessions que le natif reprend pour ce chargement (seule la première liste
 * compte). */
export function publishResumableSessions(sessionIds: Iterable<string>) {
  listing.resolve(new Set(sessionIds));
}

/** La reprise de cette session a démarré : son issue viendra de runBatch. */
export function markResumeStarted(sessionId: string) {
  entryOf(starts, sessionId).resolve();
}

/** Issue de la reprise d'une session : enregistrée (sans erreur) ou non. */
export function settleResumedTranscription(sessionId: string, error?: unknown) {
  outcomeOf(sessionId).resolve(error === undefined ? null : { error });
}

/** Attend la transcription reprise d'une réunion ; lève une erreur si le
 * natif n'a rien à reprendre ou si la reprise échoue. */
export async function waitForResumedTranscription(
  sessionId: string,
): Promise<void> {
  const listed = await within(listing.promise, LISTING_TIMEOUT_MS, new Set());
  if (!listed.has(sessionId)) {
    throw new Error(AGENT_IMPORT_INTERRUPTED_MESSAGE);
  }
  const outcome = outcomeOf(sessionId).promise;
  // Une reprise listée qui ne démarre jamais ne rendrait aucune issue, et le
  // rafraîchissement de la tâche la tiendrait hors du battement.
  const started = await within(
    Promise.race([
      entryOf(starts, sessionId).promise.then(() => true),
      outcome.then(() => true),
    ]),
    START_TIMEOUT_MS,
    false,
  );
  if (!started) throw new Error(AGENT_IMPORT_INTERRUPTED_MESSAGE);
  const settled = await outcome;
  if (settled) throw settled.error;
}

/** Vrai si la synthèse de cette réunion revient à sa tâche d'import d'agent,
 * tenue par le worker courant (le dernier à battre) : la reprise ne lance
 * alors pas la synthèse automatique, pour éviter deux synthèses. */
/**
 * La note vient d'un import demandé par un agent (issue 861) : son échec est
 * dit par l'avis de la note, qu'écrit le worker d'import, sans toast en plus.
 */
export async function isAgentImportMeeting(
  sessionId: string,
): Promise<boolean> {
  const rows = await liveQueryClient.execute<{ id: string }>(
    `SELECT id FROM local_recording_import_jobs WHERE meeting_id = ? LIMIT 1`,
    [sessionId],
  );
  return rows.length > 0;
}

export async function agentImportOwnsSummary(
  sessionId: string,
): Promise<boolean> {
  const rows = await liveQueryClient.execute<{ id: string }>(
    `SELECT id FROM local_recording_import_jobs
     WHERE meeting_id = ? AND processing_status IN ('transcribing', 'summarizing')
       AND worker_id = (SELECT id FROM local_recording_import_worker ORDER BY updated_at DESC LIMIT 1)
     LIMIT 1`,
    [sessionId],
  );
  return rows.length > 0;
}
