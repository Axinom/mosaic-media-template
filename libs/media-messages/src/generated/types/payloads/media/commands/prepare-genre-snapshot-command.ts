import type { PublishOptions } from '../types/publish-options';
/**
 * Command to prepare a genre list snapshot, which requires calls to the Localization Service, outside of the transactional inbox.
 */
export interface PrepareGenreSnapshotCommand {
  /**
   * ID of the genre list snapshot to prepare.
   */
  snapshot_id: number;
  /**
   * Snapshot publish options.
   */
  publish_options: PublishOptions;
}