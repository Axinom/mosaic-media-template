import { NavigationExplorerProps } from '@axinom/mosaic-ui';
import {
  EntityType,
  PublishingSnapshotsQuery,
} from '../../../generated/graphql';

export type SnapshotData = NonNullable<
  PublishingSnapshotsQuery['filtered']
>['nodes'][number];

export interface PublishingSnapshotExplorerProps extends Omit<
  NavigationExplorerProps<SnapshotData>,
  | 'columns'
  | 'dataProvider'
  | 'filterOptions'
  | 'bulkActions'
  | 'onCreateAction'
> {
  /**
   * Either a location to navigate to, or a function that creates a snapshot.
   * While a returned promise is pending, further clicks on "New" are ignored.
   */
  onCreateAction?:
    | Exclude<
        NavigationExplorerProps<SnapshotData>['onCreateAction'],
        () => void
      >
    | (() => void | Promise<void>);
  entityType: EntityType;
  entityId?: number;
}
