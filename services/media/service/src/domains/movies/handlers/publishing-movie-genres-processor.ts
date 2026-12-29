import {
  MovieGenresPublishedEvent,
  MovieGenresPublishedEventSchema,
  PublishServiceMessagingSettings,
} from 'media-messages';
import { createGenrePublishingProcessor } from '../../common';
import { LOCALIZATION_MOVIE_GENRE_TYPE } from '../localization/constants';

export const publishingMovieGenresProcessor = createGenrePublishingProcessor({
  table: 'movie_genres',
  localizationEntityType: LOCALIZATION_MOVIE_GENRE_TYPE,
  emptyListMessage: 'At least one genre must exist.',
  toPublishedEvent: (genres): MovieGenresPublishedEvent => ({ genres }),
  validationSchema: MovieGenresPublishedEventSchema,
  publishMessagingSettings:
    PublishServiceMessagingSettings.MovieGenresPublished,
  unpublishMessagingSettings:
    PublishServiceMessagingSettings.MovieGenresUnpublished,
});
