// @release-tracker/sync-contract — the app-owned, consumer-driven Sync Contract.
//
// SOURCE OF TRUTH: ../openapi.yaml. Run `npm run generate` after editing it to
// refresh ./generated.ts (do not hand-edit generated.ts). This barrel re-exports
// ergonomic type aliases extracted from the generated `components.schemas`, so
// both the app and the sync service consume the same names without reaching into
// `components["schemas"][...]`.

import type { components } from './generated';

type Schemas = components['schemas'];

/** The app's five canonical work-item statuses (service coerces to one of these). */
export type ContractStatus = Schemas['Status'];

export type MappedMember = Schemas['MappedMember'];
export type MappedTeam = Schemas['MappedTeam'];
export type MappedWorkStream = Schemas['MappedWorkStream'];
export type MappedSprint = Schemas['MappedSprint'];
export type MappedItem = Schemas['MappedItem'];

/** One build in the org-level catalog: a labelled, dated check-in deadline that
 *  streams and items reference. The service owns its freeze date. */
export type MappedBuild = Schemas['MappedBuild'];

/** The team-scoped sync payload (POST /teams/sync) — the team's sprints, streams and
 *  items plus the org's build catalog. Supersedes {@link MappedRelease}. */
export type TeamSyncPayload = Schemas['TeamSyncPayload'];

/** @deprecated since 0.23.0 — the release-scoped payload. Use {@link TeamSyncPayload}. */
export type MappedRelease = Schemas['MappedRelease'];

export type ConnectorConfigField = Schemas['ConnectorConfigField'];
export type ConnectorMeta = Schemas['ConnectorMeta'];
export type ValidateResult = Schemas['ValidateResult'];

/** The connector's item-type catalog + per-field schema (see ConnectorMeta.itemTypes). */
export type FieldSpec = Schemas['FieldSpec'];
export type ConnectorItemType = Schemas['ConnectorItemType'];

/** Connector vocabulary values keyed by FieldSpec.key (non-canonical fields only). */
export type AttributeBag = Schemas['AttributeBag'];

/** One native workflow state mapped to a canonical category (see ConnectorMeta.statuses). */
export type StatusDef = Schemas['StatusDef'];
/** An item's native workflow state (denormalized id + label, mirrors itemType). */
export type StatusRef = Schemas['StatusRef'];

/** One field-level validation failure (422 ValidationProblem body). */
export type FieldError = Schemas['FieldError'];
/** Body of a 422 response from createItem/push. */
export type ValidationProblem = Schemas['ValidationProblem'];

/** Request bodies (primarily for the service side). */
export type ReleaseConnectorPayload = Schemas['ReleaseConnector'];
export type TeamSyncRequest = Schemas['TeamSyncRequest'];
/** @deprecated since 0.23.0 — use {@link TeamSyncRequest}. */
export type SyncRequest = Schemas['SyncRequest'];
export type ValidateRequest = Schemas['ValidateRequest'];
export type PushItemChange = Schemas['PushItemChange'];
export type PushRequest = Schemas['PushRequest'];
export type PushResult = Schemas['PushResult'];
/** One item a push could not write, with the id of the item it failed on. */
export type PushItemError = Schemas['PushItemError'];
export type CreateItemRequest = Schemas['CreateItemRequest'];

/** Backup (optional): an opaque copy of the app's data, never forwarded to a connector. */
export type BackupEnvelope = Schemas['BackupEnvelope'];
export type BackupMeta = Schemas['BackupMeta'];
export type BackupConflict = Schemas['BackupConflict'];

/** Raw generated paths/components, for codegen-heavy consumers (e.g. typed fetch). */
export type { paths, components, operations } from './generated';

/**
 * Contract version. Must match `info.version` in openapi.yaml — and now actually
 * does: the two had drifted to 0.17.0 against a spec at 0.19.0, because nothing
 * read this constant and nothing checked it. `contractVersion.test.ts` pins them
 * together so the next drift fails a test instead of quietly misreporting which
 * contract a build speaks.
 *
 * Distinct from the app's localStorage SCHEMA_VERSION — this versions the wire
 * contract between the app and the sync service.
 */
export const SYNC_CONTRACT_VERSION = '0.23.0';
