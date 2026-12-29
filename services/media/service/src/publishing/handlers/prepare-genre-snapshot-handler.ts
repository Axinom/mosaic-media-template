import {
  buildAuthPgSettings,
  OwnerPgPool,
  transactionWithContext,
} from '@axinom/mosaic-db-common';
import { GuardedMessageHandler } from '@axinom/mosaic-id-guard';
import { MessageInfo } from '@axinom/mosaic-message-bus';
import {
  getMappedError,
  Logger,
  MosaicError,
} from '@axinom/mosaic-service-common';
import { StoreOutboxMessage } from '@axinom/mosaic-transactional-inbox-outbox';
import {
  MediaServiceMessagingSettings,
  PrepareGenreSnapshotCommand,
} from 'media-messages';
import { isDeepStrictEqual } from 'util';
import { IsolationLevel, selectOne, update } from 'zapatos/db';
import { CommonErrors, Config } from '../../common';
import { publishHandlerPermissions } from '../../domains/publishing-definition';
import {
  EntityPublishingProcessor,
  isGenrePublishingProcessor,
} from '../models';
import { buildEntityTableName, SnapshotWrapper } from '../utils';

/**
 * Prepares a genre list snapshot, and publishes it if requested.
 *
 * This is a plain RabbitMQ handler instead of a transactional inbox handler:
 * the inbox processes each message inside one database transaction, but the
 * localizations of every genre are fetched from the Localization Service. The
 * genres are read and localized without an open transaction, and the result
 * is saved in a short transaction that also stores the outbox message.
 */
export class PrepareGenreSnapshotHandler extends GuardedMessageHandler<PrepareGenreSnapshotCommand> {
  private readonly logger: Logger;

  constructor(
    private readonly publishingProcessors: EntityPublishingProcessor[],
    private readonly ownerPool: OwnerPgPool,
    private readonly storeOutboxMessage: StoreOutboxMessage,
    private readonly config: Config,
  ) {
    super(
      MediaServiceMessagingSettings.PrepareGenreSnapshot.messageType,
      publishHandlerPermissions,
      config.serviceId,
      {
        tenantId: config.tenantId,
        environmentId: config.environmentId,
        authEndpoint: config.idServiceAuthBaseUrl,
      },
    );
    this.logger = new Logger({
      config,
      context: PrepareGenreSnapshotHandler.name,
    });
  }

  override async onMessage(
    { snapshot_id, publish_options }: PrepareGenreSnapshotCommand,
    message: MessageInfo<PrepareGenreSnapshotCommand>,
  ): Promise<void> {
    const snapshot = await selectOne(
      'snapshots',
      { id: snapshot_id, snapshot_state: 'INITIALIZATION' },
      { columns: ['entity_type'] },
    ).run(this.ownerPool);
    if (!snapshot) {
      this.logger.debug({
        message: 'The snapshot is no longer in INITIALIZATION, skipping.',
        details: { snapshotId: snapshot_id },
      });
      return;
    }

    const table = buildEntityTableName(snapshot.entity_type);
    const processor = this.publishingProcessors.find((p) => p.type === table);
    if (!processor || !isGenrePublishingProcessor(processor)) {
      // A retry cannot succeed, so the snapshot fails right away.
      this.logger.error({
        message: `Entity type '${snapshot.entity_type}' has no genre publishing processor.`,
        details: { snapshotId: snapshot_id },
      });
      await this.setErrorState(snapshot_id, message);
      return;
    }

    // The authentication middleware rejects messages without a token.
    const authToken = message.envelope.auth_token!;
    const items = await processor.loadItems(this.ownerPool);
    const aggregation = await processor.aggregateItems(
      items,
      authToken,
      this.config,
    );

    await transactionWithContext(
      this.ownerPool,
      IsolationLevel.RepeatableRead,
      buildAuthPgSettings(this.getSubject(message), this.config.serviceId),
      async (txn) => {
        // A concurrent delivery holding the lock makes this wait. Its commit
        // fails this repeatable read transaction, Zapatos retries it, and the
        // snapshot is then skipped.
        const lockedSnapshot = await selectOne(
          'snapshots',
          { id: snapshot_id, snapshot_state: 'INITIALIZATION' },
          { columns: ['id'], lock: { for: 'UPDATE' } },
        ).run(txn);
        if (!lockedSnapshot) {
          return;
        }
        if (!isDeepStrictEqual(await processor.loadItems(txn), items)) {
          // Thrown to retry the message with the current items.
          throw new MosaicError({
            ...CommonErrors.SnapshotSourceChanged,
            messageParams: [snapshot_id],
          });
        }

        const wrapper = new SnapshotWrapper(
          snapshot_id,
          txn,
          this.storeOutboxMessage,
          this.config,
        );
        await wrapper.validateAndSave(processor, aggregation);
        if (publish_options.action === 'PUBLISH_NOW') {
          await wrapper.publish(processor.publishMessagingSettings, authToken);
        }
      },
    );
  }

  override async onMessageFailure(
    { snapshot_id }: PrepareGenreSnapshotCommand,
    message: MessageInfo<PrepareGenreSnapshotCommand>,
    _error: Error,
  ): Promise<void> {
    await this.setErrorState(snapshot_id, message);
  }

  override mapError(error: unknown): Error {
    return getMappedError(error);
  }

  private async setErrorState(
    snapshotId: number,
    message: MessageInfo<PrepareGenreSnapshotCommand>,
  ): Promise<void> {
    // Messages that failed authentication have no subject.
    const pgSettings =
      'subject' in message
        ? buildAuthPgSettings(this.getSubject(message), this.config.serviceId)
        : {};
    await transactionWithContext(
      this.ownerPool,
      IsolationLevel.ReadCommitted,
      pgSettings,
      async (txn) => {
        await update(
          'snapshots',
          { snapshot_state: 'ERROR' },
          { id: snapshotId, snapshot_state: 'INITIALIZATION' },
        ).run(txn);
      },
    );
  }
}
