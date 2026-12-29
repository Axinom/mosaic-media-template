import { Queryable } from 'zapatos/db';
import { Config } from '../../common';
import { SnapshotAggregationResults } from '../utils';
import { EntityPublishingProcessor } from './entity-publishing-processor';

/** Genre row that is published as an item of the genre list. */
export interface GenreSourceItem {
  id: number;
  title: string;
  sort_order: number;
}

/**
 * Publishing processor of a genre list. Its snapshot is prepared in separate
 * steps, so the Localization Service is never called while a database
 * transaction is open.
 */
export interface GenrePublishingProcessor extends EntityPublishingProcessor {
  /** Reads the genres, ordered by `sort_order`. */
  loadItems: (queryable: Queryable) => Promise<GenreSourceItem[]>;
  /**
   * Builds the snapshot data of the genres, fetching their localizations if
   * localization is enabled. Does not access the database.
   */
  aggregateItems: (
    items: GenreSourceItem[],
    authToken: string,
    config: Config,
  ) => Promise<SnapshotAggregationResults>;
}

export const isGenrePublishingProcessor = (
  processor: EntityPublishingProcessor,
): processor is GenrePublishingProcessor => 'loadItems' in processor;
