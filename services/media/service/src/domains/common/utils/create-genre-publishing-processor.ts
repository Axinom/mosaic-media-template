import { PublishServiceMessagingSettings } from 'media-messages';
import { all, Queryable, select } from 'zapatos/db';
import { Config, DEFAULT_LOCALE_TAG } from '../../../common';
import {
  buildPublishingId,
  GenrePublishingProcessor,
  GenreSourceItem,
  SnapshotAggregationResults,
  SnapshotValidationResult,
} from '../../../publishing';
import {
  getListItemLocalizationsMetadata,
  ListItemLocalization,
} from './get-list-item-localizations-metadata';

/** Genre tables; each has `id`, `title`, and `sort_order`. */
export type GenreTable = 'movie_genres' | 'tvshow_genres';

/** One genre of a published genre list. */
export interface PublishedGenre {
  content_id: string;
  order_no: number;
  localizations: ListItemLocalization[];
}

export interface GenrePublishingOptions<TEvent> {
  /** Genre table whose rows are published. */
  table: GenreTable;
  /** Entity type the genres are registered with in the Localization Service. */
  localizationEntityType: string;
  /** Validation error reported when there are no genres. */
  emptyListMessage: string;
  /** Wraps the genres (ordered by `sort_order`) into the published event. */
  toPublishedEvent: (genres: PublishedGenre[]) => TEvent;
  validationSchema: Record<string, unknown>;
  publishMessagingSettings: PublishServiceMessagingSettings;
  unpublishMessagingSettings: PublishServiceMessagingSettings;
}

/**
 * Creates the publishing processor of a genre list that is published as one
 * snapshot, such as movie genres.
 *
 * With localization enabled, the snapshot is prepared by the
 * `PrepareGenreSnapshotHandler` outside of the transactional inbox. The
 * `aggregator` is used when localization is disabled and makes no remote calls
 * then. Genres without localizations fall back to their title in the default
 * locale.
 */
export const createGenrePublishingProcessor = <TEvent>({
  table,
  localizationEntityType,
  emptyListMessage,
  toPublishedEvent,
  validationSchema,
  publishMessagingSettings,
  unpublishMessagingSettings,
}: GenrePublishingOptions<TEvent>): GenrePublishingProcessor => {
  const loadItems = async (queryable: Queryable): Promise<GenreSourceItem[]> =>
    select(table, all, {
      columns: ['id', 'title', 'sort_order'],
      order: { by: 'sort_order', direction: 'ASC' },
    }).run(queryable);

  const aggregateItems = async (
    items: GenreSourceItem[],
    authToken: string,
    config: Config,
  ): Promise<SnapshotAggregationResults> => {
    if (items.length === 0) {
      return {
        result: toPublishedEvent([]),
        validation: [
          { message: emptyListMessage, severity: 'ERROR', context: 'METADATA' },
        ],
      };
    }

    const genres: PublishedGenre[] = [];
    const validation: SnapshotValidationResult[] = [];
    for (const item of items) {
      const localizations = config.isLocalizationEnabled
        ? await getListItemLocalizationsMetadata(
            config,
            authToken,
            localizationEntityType,
            item.id.toString(),
          )
        : undefined;
      genres.push({
        content_id: buildPublishingId(table, item.id),
        order_no: item.sort_order,
        localizations: localizations?.result ?? [
          {
            is_default_locale: true,
            language_tag: DEFAULT_LOCALE_TAG,
            title: item.title,
          },
        ],
      });
      // Attributes the messages to the item within the list snapshot.
      for (const result of localizations?.validation ?? []) {
        validation.push({
          ...result,
          message: `${result.message} (${item.title})`,
        });
      }
    }
    return { result: toPublishedEvent(genres), validation };
  };

  return {
    type: table,
    aggregator: async (_entityId, authToken, config, queryable) =>
      aggregateItems(await loadItems(queryable), authToken, config),
    loadItems,
    aggregateItems,
    validationSchema,
    publishMessagingSettings,
    unpublishMessagingSettings,
  };
};
