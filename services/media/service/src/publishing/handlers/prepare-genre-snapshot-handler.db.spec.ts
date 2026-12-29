import { OwnerPgPool } from '@axinom/mosaic-db-common';
import { AuthenticatedManagementSubject } from '@axinom/mosaic-id-guard';
import { MessageInfo } from '@axinom/mosaic-message-bus';
import { StoreOutboxMessage } from '@axinom/mosaic-transactional-inbox-outbox';
import { randomUUID } from 'crypto';
import {
  PrepareGenreSnapshotCommand,
  PublishServiceMessagingSettings,
} from 'media-messages';
import { Pool } from 'pg';
import type { MockInstance } from 'vitest';
import { EntityTypeEnum, SnapshotStateEnum } from 'zapatos/custom';
import { all, insert, select, selectExactlyOne, update } from 'zapatos/db';
import { movie_genres, snapshots } from 'zapatos/schema';
import * as listItemLocalizations from '../../domains/common/utils/get-list-item-localizations-metadata';
import { publishingMovieGenresProcessor } from '../../domains/movies/handlers/publishing-movie-genres-processor';
import { publishingTvshowGenresProcessor } from '../../domains/tvshows/handlers/publishing-tvshow-genres-processor';
import { mockPublishingProcessor } from '../../tests/ingest/mock-publish-processor';
import {
  createTestContext,
  createTestUser,
  ITestContext,
} from '../../tests/test-utils';
import { PrepareGenreSnapshotHandler } from './prepare-genre-snapshot-handler';

describe('PrepareGenreSnapshotHandler', () => {
  let ctx: ITestContext;
  let user: AuthenticatedManagementSubject;
  let storeOutboxMessage: StoreOutboxMessage;
  let handler: PrepareGenreSnapshotHandler;
  let localizationsSpy: MockInstance<
    typeof listItemLocalizations.getListItemLocalizationsMetadata
  >;
  let genre: movie_genres.JSONSelectable;
  let snapshot: snapshots.JSONSelectable;
  let messages: unknown[] = [];
  const authToken = 'does-not-matter-as-request-is-mocked';
  const localizations = [
    { is_default_locale: true, language_tag: 'en-US', title: 'Drama' },
  ];
  const processors = [
    mockPublishingProcessor,
    publishingMovieGenresProcessor,
    publishingTvshowGenresProcessor,
  ];

  const createListSnapshot = async (
    entityType: EntityTypeEnum = 'MOVIE_GENRE',
  ): Promise<snapshots.JSONSelectable> =>
    insert('snapshots', {
      entity_id: 0,
      entity_type: entityType,
      publish_id: `${entityType.toLowerCase()}-0`,
      job_id: randomUUID(),
      snapshot_no: 1,
      is_list_snapshot: true,
    }).run(ctx.ownerPool);

  const createMessage = (
    payload: PrepareGenreSnapshotCommand,
  ): MessageInfo<PrepareGenreSnapshotCommand> =>
    ({
      envelope: { auth_token: authToken, payload },
      subject: user,
    }) as unknown as MessageInfo<PrepareGenreSnapshotCommand>;

  const prepare = async (
    snapshotId: number,
    action: PrepareGenreSnapshotCommand['publish_options']['action'] = 'PUBLISH_NOW',
    prepareHandler = handler,
  ): Promise<void> => {
    const payload: PrepareGenreSnapshotCommand = {
      snapshot_id: snapshotId,
      publish_options: { action },
    };
    await prepareHandler.onMessage(payload, createMessage(payload));
  };

  const getSnapshot = async (id: number): Promise<snapshots.JSONSelectable> =>
    selectExactlyOne('snapshots', { id }).run(ctx.ownerPool);

  beforeAll(async () => {
    ctx = await createTestContext();
    user = createTestUser(ctx.config.serviceId);
    storeOutboxMessage = vi.fn(
      async (_aggregateId, { messageType }, payload, _client, optionalData) => {
        messages.push({
          messageType,
          payload,
          envelopeOverrides: optionalData?.envelopeOverrides,
        });
      },
    );
    handler = new PrepareGenreSnapshotHandler(
      processors,
      ctx.ownerPool,
      storeOutboxMessage,
      ctx.config,
    );
  });

  beforeEach(async () => {
    genre = await insert('movie_genres', {
      title: 'Drama',
      sort_order: 1,
    }).run(ctx.ownerPool);
    snapshot = await createListSnapshot();
    localizationsSpy = vi
      .spyOn(listItemLocalizations, 'getListItemLocalizationsMetadata')
      .mockResolvedValue({ result: localizations, validation: [] });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.truncate('movie_genres');
    await ctx.truncate('tvshow_genres');
    await ctx.truncate('snapshots');
    messages = [];
  });

  afterAll(async () => {
    await ctx.dispose();
  });

  describe('onMessage', () => {
    it('PUBLISH_NOW -> snapshot prepared with localizations and published', async () => {
      // Act
      await prepare(snapshot.id);

      // Assert
      expect(localizationsSpy).toHaveBeenCalledWith(
        ctx.config,
        authToken,
        'movie_genre',
        genre.id.toString(),
      );
      const genres = [
        {
          content_id: `movie_genre-${genre.id}`,
          order_no: 1,
          localizations,
        },
      ];
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'PUBLISHED',
        validation_status: 'OK',
        snapshot_json: { genres },
      });
      expect(messages).toEqual([
        {
          messageType:
            PublishServiceMessagingSettings.MovieGenresPublished.messageType,
          payload: { genres },
          envelopeOverrides: { auth_token: authToken },
        },
      ]);
    });

    it('NO_PUBLISH -> snapshot prepared and not published', async () => {
      // Act
      await prepare(snapshot.id, 'NO_PUBLISH');

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'READY',
      });
      expect(messages).toEqual([]);
    });

    it('TV show genre snapshot -> prepared with the TV show genres', async () => {
      // Arrange
      const tvshowGenre = await insert('tvshow_genres', {
        title: 'Comedy',
        sort_order: 1,
      }).run(ctx.ownerPool);
      const tvshowSnapshot = await createListSnapshot('TVSHOW_GENRE');

      // Act
      await prepare(tvshowSnapshot.id, 'NO_PUBLISH');

      // Assert
      expect(localizationsSpy).toHaveBeenCalledWith(
        ctx.config,
        authToken,
        'tv_show_genre',
        tvshowGenre.id.toString(),
      );
      expect(await getSnapshot(tvshowSnapshot.id)).toMatchObject({
        snapshot_state: 'READY',
        snapshot_json: {
          genres: [
            {
              content_id: `tvshow_genre-${tvshowGenre.id}`,
              order_no: 1,
              localizations,
            },
          ],
        },
      });
    });

    it('localization validation messages -> stored for the snapshot with the genre title', async () => {
      // Arrange
      localizationsSpy.mockResolvedValue({
        result: undefined,
        validation: [
          { context: 'LOCALIZATION', message: 'missing', severity: 'ERROR' },
        ],
      });

      // Act
      await prepare(snapshot.id);

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'INVALID',
        validation_status: 'ERRORS',
      });
      const validation = await select('snapshot_validation_results', {
        snapshot_id: snapshot.id,
      }).run(ctx.ownerPool);
      expect(validation).toMatchObject([
        {
          context: 'LOCALIZATION',
          message: 'missing (Drama)',
          severity: 'ERROR',
        },
      ]);
      expect(messages).toEqual([]);
    });

    it.each<SnapshotStateEnum>(['READY', 'PUBLISHED', 'ERROR'])(
      'snapshot state is %p -> nothing prepared',
      async (state) => {
        // Arrange
        await update(
          'snapshots',
          { snapshot_state: state },
          { id: snapshot.id },
        ).run(ctx.ownerPool);

        // Act
        await prepare(snapshot.id);

        // Assert
        expect(localizationsSpy).not.toHaveBeenCalled();
        expect(await getSnapshot(snapshot.id)).toMatchObject({
          snapshot_state: state,
          snapshot_json: null,
        });
        expect(messages).toEqual([]);
      },
    );

    it('localization requests in progress -> no database connection held', async () => {
      // Arrange
      const singleConnectionPool = new Pool({
        connectionString: ctx.config.dbOwnerConnectionString,
        max: 1,
        connectionTimeoutMillis: 2_000,
      }) as OwnerPgPool;
      const boundaryHandler = new PrepareGenreSnapshotHandler(
        processors,
        singleConnectionPool,
        storeOutboxMessage,
        ctx.config,
      );
      localizationsSpy.mockImplementation(async () => {
        // Fails with a connection timeout if the handler holds the only connection.
        await select('movie_genres', all).run(singleConnectionPool);
        return { result: localizations, validation: [] };
      });

      // Act
      try {
        await prepare(snapshot.id, 'PUBLISH_NOW', boundaryHandler);
      } finally {
        await singleConnectionPool.end();
      }

      // Assert
      expect(localizationsSpy).toHaveBeenCalledTimes(1);
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'PUBLISHED',
      });
    });

    it('genre renamed during localization -> rejected without saving, so a retry uses the current genres', async () => {
      // Arrange
      localizationsSpy.mockImplementation(async () => {
        await update(
          'movie_genres',
          { title: 'Renamed' },
          { id: genre.id },
        ).run(ctx.ownerPool);
        return { result: localizations, validation: [] };
      });

      // Act & Assert
      await expect(prepare(snapshot.id)).rejects.toMatchObject({
        code: 'SNAPSHOT_SOURCE_CHANGED',
      });
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'INITIALIZATION',
        snapshot_json: null,
      });
      expect(messages).toEqual([]);
    });

    it('snapshot completed by another delivery during localization -> not saved or published again', async () => {
      // Arrange
      localizationsSpy.mockImplementation(async () => {
        await update(
          'snapshots',
          { snapshot_state: 'READY' },
          { id: snapshot.id },
        ).run(ctx.ownerPool);
        return { result: localizations, validation: [] };
      });

      // Act
      await prepare(snapshot.id);

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'READY',
        snapshot_json: null,
      });
      expect(messages).toEqual([]);
    });

    it('snapshot completed by a concurrent delivery while locked -> skipped without error', async () => {
      // Arrange
      const otherDelivery = await ctx.ownerPool.connect();
      let completeOtherDelivery: Promise<void> | undefined;
      localizationsSpy.mockImplementation(async () => {
        await otherDelivery.query('BEGIN');
        await update(
          'snapshots',
          { snapshot_state: 'READY' },
          { id: snapshot.id },
        ).run(otherDelivery);
        completeOtherDelivery = (async () => {
          // Commits once the handler waits for the snapshot lock.
          const lockWaits = `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`;
          while ((await otherDelivery.query(lockWaits)).rowCount === 0) {
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          await otherDelivery.query('COMMIT');
        })();
        return { result: localizations, validation: [] };
      });

      // Act
      try {
        await prepare(snapshot.id);
        await completeOtherDelivery;
      } finally {
        otherDelivery.release();
      }

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'READY',
        snapshot_json: null,
      });
      expect(messages).toEqual([]);
    });

    it('snapshot of an entity type without a genre processor -> snapshot state ERROR without a retry', async () => {
      // Arrange
      const movieSnapshot = await createListSnapshot('MOVIE');

      // Act
      await prepare(movieSnapshot.id);

      // Assert
      expect(localizationsSpy).not.toHaveBeenCalled();
      expect(await getSnapshot(movieSnapshot.id)).toMatchObject({
        snapshot_state: 'ERROR',
      });
      expect(messages).toEqual([]);
    });

    it('Localization Service fails -> rejected and snapshot left for retry', async () => {
      // Arrange
      localizationsSpy.mockRejectedValue(new Error('Localization failed'));

      // Act & Assert
      await expect(prepare(snapshot.id)).rejects.toThrow('Localization failed');
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'INITIALIZATION',
      });
      expect(messages).toEqual([]);
    });
  });

  describe('onMessageFailure', () => {
    const fail = async (snapshotId: number): Promise<void> => {
      const payload: PrepareGenreSnapshotCommand = {
        snapshot_id: snapshotId,
        publish_options: { action: 'PUBLISH_NOW' },
      };
      await handler.onMessageFailure(
        payload,
        createMessage(payload),
        new Error('Localization failed'),
      );
    };

    it('snapshot in INITIALIZATION -> snapshot state ERROR', async () => {
      // Act
      await fail(snapshot.id);

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'ERROR',
      });
    });

    it('message failed authentication -> snapshot state ERROR', async () => {
      // Arrange
      const payload: PrepareGenreSnapshotCommand = {
        snapshot_id: snapshot.id,
        publish_options: { action: 'PUBLISH_NOW' },
      };
      const unauthenticatedMessage = {
        envelope: { payload },
      } as unknown as MessageInfo<PrepareGenreSnapshotCommand>;

      // Act
      await handler.onMessageFailure(
        payload,
        unauthenticatedMessage,
        new Error('The message envelope must contain an authentication token'),
      );

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'ERROR',
      });
    });

    it('snapshot already published -> snapshot state kept', async () => {
      // Arrange
      await update(
        'snapshots',
        { snapshot_state: 'PUBLISHED' },
        { id: snapshot.id },
      ).run(ctx.ownerPool);

      // Act
      await fail(snapshot.id);

      // Assert
      expect(await getSnapshot(snapshot.id)).toMatchObject({
        snapshot_state: 'PUBLISHED',
      });
    });
  });
});
