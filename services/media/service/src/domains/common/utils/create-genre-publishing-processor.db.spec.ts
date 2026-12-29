import { PublishServiceMessagingSettings } from 'media-messages';
import type { MockInstance } from 'vitest';
import { insert } from 'zapatos/db';
import { DEFAULT_LOCALE_TAG } from '../../../common';
import { GenreSourceItem, SnapshotValidationResult } from '../../../publishing';
import { createTestContext, ITestContext } from '../../../tests/test-utils';
import {
  createGenrePublishingProcessor,
  PublishedGenre,
} from './create-genre-publishing-processor';
import * as listItemLocalizations from './get-list-item-localizations-metadata';
import { ListItemLocalization } from './get-list-item-localizations-metadata';

describe('createGenrePublishingProcessor', () => {
  let ctx: ITestContext;
  let localizationsSpy: MockInstance<
    typeof listItemLocalizations.getListItemLocalizationsMetadata
  >;
  const authToken = 'does-not-matter-as-request-is-mocked';
  const localizationEntityType = 'some_list_item';
  const emptyListMessage = 'At least one item must exist.';

  const processor = createGenrePublishingProcessor({
    table: 'movie_genres',
    localizationEntityType,
    emptyListMessage,
    toPublishedEvent: (items: PublishedGenre[]) => ({ items }),
    validationSchema: { type: 'object' },
    publishMessagingSettings:
      PublishServiceMessagingSettings.MovieGenresPublished,
    unpublishMessagingSettings:
      PublishServiceMessagingSettings.MovieGenresUnpublished,
  });

  const item1: GenreSourceItem = {
    id: 1,
    title: 'Item1',
    sort_order: 1,
  };
  const item2: GenreSourceItem = {
    id: 2,
    title: 'Item2',
    sort_order: 2,
  };

  const localized = (id: string): ListItemLocalization => ({
    title: `localized ${id}`,
    language_tag: 'de-DE',
    is_default_locale: false,
  });
  const warning = (id: string): SnapshotValidationResult => ({
    context: 'LOCALIZATION',
    message: `warning ${id}`,
    severity: 'WARNING',
  });
  const defaultLocalization = (
    item: GenreSourceItem,
  ): ListItemLocalization => ({
    is_default_locale: true,
    language_tag: DEFAULT_LOCALE_TAG,
    title: item.title,
  });

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  beforeEach(() => {
    localizationsSpy = vi
      .spyOn(listItemLocalizations, 'getListItemLocalizationsMetadata')
      .mockImplementation(async (_config, _token, _type, id) => ({
        result: [localized(id)],
        validation: [warning(id)],
      }));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.truncate('movie_genres');
  });

  afterAll(async () => {
    await ctx.dispose();
  });

  describe('loadItems', () => {
    it('rows -> items ordered by sort_order', async () => {
      // Arrange
      const second = await insert('movie_genres', {
        title: 'Second',
        sort_order: 2,
      }).run(ctx.ownerPool);
      const first = await insert('movie_genres', {
        title: 'First',
        sort_order: 1,
      }).run(ctx.ownerPool);

      // Act
      const items = await processor.loadItems(ctx.ownerPool);

      // Assert
      expect(items).toEqual([
        { id: first.id, title: 'First', sort_order: 1 },
        { id: second.id, title: 'Second', sort_order: 2 },
      ]);
    });
  });

  describe('aggregateItems', () => {
    it('no items -> empty published event with the configured error', async () => {
      // Act
      const result = await processor.aggregateItems([], authToken, ctx.config);

      // Assert
      expect(localizationsSpy).not.toHaveBeenCalled();
      expect(result).toEqual({
        result: { items: [] },
        validation: [
          { context: 'METADATA', message: emptyListMessage, severity: 'ERROR' },
        ],
      });
    });

    it('items with localizations -> localized with the configured entity type, validation attributed to the item title', async () => {
      // Act
      const result = await processor.aggregateItems(
        [item1, item2],
        authToken,
        ctx.config,
      );

      // Assert
      expect(localizationsSpy.mock.calls).toEqual([
        [ctx.config, authToken, localizationEntityType, '1'],
        [ctx.config, authToken, localizationEntityType, '2'],
      ]);
      expect(result).toEqual({
        result: {
          items: [
            {
              content_id: 'movie_genre-1',
              order_no: 1,
              localizations: [localized('1')],
            },
            {
              content_id: 'movie_genre-2',
              order_no: 2,
              localizations: [localized('2')],
            },
          ],
        },
        validation: [
          { ...warning('1'), message: 'warning 1 (Item1)' },
          { ...warning('2'), message: 'warning 2 (Item2)' },
        ],
      });
    });

    it('item without localizations -> default locale entry with the item title', async () => {
      // Arrange
      localizationsSpy.mockResolvedValue({ result: undefined, validation: [] });

      // Act
      const result = await processor.aggregateItems(
        [item1],
        authToken,
        ctx.config,
      );

      // Assert
      expect(result).toEqual({
        result: {
          items: [
            {
              content_id: 'movie_genre-1',
              order_no: 1,
              localizations: [defaultLocalization(item1)],
            },
          ],
        },
        validation: [],
      });
    });

    it('localization disabled -> Localization Service not called, default locale entries', async () => {
      // Arrange
      const config = { ...ctx.config, isLocalizationEnabled: false };

      // Act
      const result = await processor.aggregateItems([item1], authToken, config);

      // Assert
      expect(localizationsSpy).not.toHaveBeenCalled();
      expect(result).toEqual({
        result: {
          items: [
            {
              content_id: 'movie_genre-1',
              order_no: 1,
              localizations: [defaultLocalization(item1)],
            },
          ],
        },
        validation: [],
      });
    });

    it('Localization Service fails -> rejects', async () => {
      // Arrange
      localizationsSpy.mockRejectedValue(new Error('Localization failed'));

      // Act & Assert
      await expect(
        processor.aggregateItems([item1], authToken, ctx.config),
      ).rejects.toThrow('Localization failed');
    });
  });

  describe('aggregator', () => {
    it('localization disabled -> rows aggregated with default locale entries', async () => {
      // Arrange
      const config = { ...ctx.config, isLocalizationEnabled: false };
      const row = await insert('movie_genres', {
        title: 'Row',
        sort_order: 1,
      }).run(ctx.ownerPool);

      // Act
      const result = await processor.aggregator(
        0,
        authToken,
        config,
        ctx.ownerPool,
      );

      // Assert
      expect(localizationsSpy).not.toHaveBeenCalled();
      expect(result).toEqual({
        result: {
          items: [
            {
              content_id: `movie_genre-${row.id}`,
              order_no: 1,
              localizations: [defaultLocalization(row)],
            },
          ],
        },
        validation: [],
      });
    });
  });
});
