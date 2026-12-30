import { insert } from 'zapatos/db';
import { commonPublishValidator } from '../../../publishing';
import { createTestContext, ITestContext } from '../../../tests/test-utils';
import * as listItemLocalizations from '../../common/utils/get-list-item-localizations-metadata';
import { publishingMovieGenresProcessor } from './publishing-movie-genres-processor';

describe('publishingMovieGenresProcessor', () => {
  let ctx: ITestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.truncate('movie_genres');
  });

  afterAll(async () => {
    await ctx.dispose();
  });

  it('movie genres -> published as a genres event with movie_genre localizations', async () => {
    // Arrange
    const genre = await insert('movie_genres', {
      title: 'Drama',
      sort_order: 1,
    }).run(ctx.ownerPool);
    const localizations = [
      { is_default_locale: true, language_tag: 'en-US', title: 'Drama' },
    ];
    const localizationsSpy = vi
      .spyOn(listItemLocalizations, 'getListItemLocalizationsMetadata')
      .mockResolvedValue({ result: localizations, validation: [] });

    // Act
    const items = await publishingMovieGenresProcessor.loadItems(ctx.ownerPool);
    const result = await publishingMovieGenresProcessor.aggregateItems(
      items,
      'token',
      ctx.config,
    );

    // Assert
    expect(publishingMovieGenresProcessor.type).toBe('movie_genres');
    expect(localizationsSpy).toHaveBeenCalledWith(
      ctx.config,
      'token',
      'movie_genre',
      genre.id.toString(),
    );
    expect(result).toEqual({
      result: {
        genres: [
          {
            content_id: `movie_genre-${genre.id}`,
            order_no: 1,
            localizations,
          },
        ],
      },
      validation: [],
    });
  });

  // First test starts with empty object and each next test tries to fix validation errors in a somewhat minimal way until a minimal valid object is produced.
  describe('commonPublishValidator and validator', () => {
    it('empty object -> required property error', async () => {
      // Act
      const result = await commonPublishValidator(
        {
          result: {},
          validation: [],
        } as any,
        publishingMovieGenresProcessor.validationSchema,
        publishingMovieGenresProcessor.validator,
      );

      // Assert
      expect(result).toEqual([
        {
          context: 'METADATA',
          message: `Property 'genres' is required.`,
          severity: 'ERROR',
        },
      ]);
    });

    it('object with empty required property and custom error -> errors', async () => {
      // Act
      const customError = {
        context: 'METADATA',
        message:
          'JSON path "movie_genre" must have required property \'genres\' (line: 1, column: 1)',
        severity: 'ERROR',
      };
      const result = await commonPublishValidator(
        {
          result: {
            genres: [],
          },
          validation: [customError],
        } as any,
        publishingMovieGenresProcessor.validationSchema,
        publishingMovieGenresProcessor.validator,
      );

      // Assert
      expect(result).toEqual([customError]);
    });

    it('full object with null properties -> errors', async () => {
      // Act
      const result = await commonPublishValidator(
        {
          result: {
            genres: [
              {
                content_id: null,
                order_no: null,
                localizations: null,
              },
            ],
          },
          validation: [],
        } as any,
        publishingMovieGenresProcessor.validationSchema,
        publishingMovieGenresProcessor.validator,
      );

      // Assert
      expect(result).toEqual([
        {
          context: 'METADATA',
          message: `Property 'content_id' of the first genre should be of type 'string'.`,
          severity: 'ERROR',
        },
        {
          context: 'METADATA',
          message: `Property 'order_no' of the first genre should be of type 'integer'.`,
          severity: 'ERROR',
        },
        {
          context: 'METADATA',
          message: `Property 'localizations' of the first genre should be of type 'array'.`,
          severity: 'ERROR',
        },
      ]);
    });

    it('full object with empty properties -> errors', async () => {
      // Act
      const result = await commonPublishValidator(
        {
          result: {
            genres: [
              {
                content_id: '',
                order_no: 0,
                localizations: [
                  { title: 123, is_default_locale: 'no', language_tag: null },
                ],
              },
            ],
          },
          validation: [],
        } as any,
        publishingMovieGenresProcessor.validationSchema,
        publishingMovieGenresProcessor.validator,
      );

      // Assert
      expect(result).toEqual([
        {
          context: 'METADATA',
          message: `Property 'content_id' of the first genre should match the pattern "^(movie_genre)-([a-zA-Z0-9_-]+)$".`,
          severity: 'ERROR',
        },
        {
          context: 'METADATA',
          message:
            "Property 'is_default_locale' of the first localization of the first genre should be of type 'boolean'.",
          severity: 'ERROR',
        },
        {
          context: 'METADATA',
          message:
            "Property 'language_tag' of the first localization of the first genre should be of type 'string'.",
          severity: 'ERROR',
        },
        {
          context: 'METADATA',
          message:
            "Property 'title' of the first localization of the first genre should be of type 'string'.",
          severity: 'ERROR',
        },
      ]);
    });

    it('full object with full properties -> errors', async () => {
      // Act
      const result = await commonPublishValidator(
        {
          result: {
            genres: [
              {
                content_id: 'movie_genre-1',
                order_no: 1,
                localizations: [
                  {
                    title: 'Action',
                    is_default_locale: true,
                    language_tag: 'en-US',
                  },
                  {
                    title: 'localized title 1',
                    is_default_locale: false,
                    language_tag: 'et-EE',
                  },
                  {
                    title: 'localized title 2',
                    is_default_locale: false,
                    language_tag: 'de-DE',
                  },
                ],
              },
              {
                content_id: 'movie_genre-2',
                order_no: 2,
                localizations: [
                  {
                    title: 'Adventure',
                    is_default_locale: true,
                    language_tag: 'en-US',
                  },
                  {
                    title: 'localized title 1',
                    is_default_locale: false,
                    language_tag: 'et-EE',
                  },
                  {
                    title: 'localized title 2',
                    is_default_locale: false,
                    language_tag: 'de-DE',
                  },
                ],
              },
            ],
          },
          validation: [],
        } as any,
        publishingMovieGenresProcessor.validationSchema,
        publishingMovieGenresProcessor.validator,
      );

      // Assert
      expect(result).toEqual([]);
    });
  });
});
