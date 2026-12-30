import {
  PublishServiceMessagingSettings,
  TvshowGenresPublishedEvent,
  TvshowGenresPublishedEventSchema,
} from 'media-messages';
import { createGenrePublishingProcessor } from '../../common';
import { LOCALIZATION_TVSHOW_GENRE_TYPE } from '../localization/constants';

export const publishingTvshowGenresProcessor = createGenrePublishingProcessor({
  table: 'tvshow_genres',
  localizationEntityType: LOCALIZATION_TVSHOW_GENRE_TYPE,
  emptyListMessage: 'At least one genre must exist.',
  toPublishedEvent: (genres): TvshowGenresPublishedEvent => ({ genres }),
  validationSchema: TvshowGenresPublishedEventSchema,
  publishMessagingSettings:
    PublishServiceMessagingSettings.TvshowGenresPublished,
  unpublishMessagingSettings:
    PublishServiceMessagingSettings.TvshowGenresUnpublished,
});
