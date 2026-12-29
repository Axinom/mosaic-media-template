import { rejectionOf } from '@axinom/mosaic-service-common';
import { CommonErrors, Config } from '../../../common';
import * as localization from '../../../generated/graphql/localization';
import {
  EntityLocalizationValidationSeverity,
  EntityLocalizationValidationStatus,
} from '../../../generated/graphql/localization';
import { createTestConfig } from '../../../tests/test-utils';
import { getListItemLocalizationsMetadata } from './get-list-item-localizations-metadata';
import {
  GqlLocalization,
  GqlLocalizationValidationMessage,
} from './get-localizations-metadata';

const validateEntityLocalizations = vi.fn();
let publishResult: () => unknown = () => undefined;
vi.spyOn(localization, 'getSdk').mockImplementation(
  () =>
    ({
      PrepareEntityLocalizationsForPublishing: async () => publishResult(),
      ValidateEntityLocalizations: validateEntityLocalizations,
    }) as unknown as localization.Sdk,
);

describe('getListItemLocalizationsMetadata', () => {
  const token = 'does-not-matter-as-request-is-mocked';
  const entityType = 'movie_genre';
  let config: Config;

  const validationResponse = (
    messages: GqlLocalizationValidationMessage[],
    hash?: string,
  ): unknown => ({
    data: {
      validateEntityLocalizations: {
        validationHash: hash,
        validationMessages: messages,
        validationStatus:
          hash && messages.length === 0
            ? EntityLocalizationValidationStatus.Ok
            : messages.some(
                  (x) =>
                    x.severity === EntityLocalizationValidationSeverity.Error,
                )
              ? EntityLocalizationValidationStatus.Errors
              : EntityLocalizationValidationStatus.Warnings,
      },
    },
  });

  const publishResponse = (
    localizations: (GqlLocalization & { title: string })[],
  ): unknown => ({
    data: { prepareEntityLocalizationsForPublishing: { localizations } },
  });

  const threeLocales = [
    {
      '@isDefaultLocale': true,
      '@languageTag': 'en-US',
      title: 'source title',
    },
    {
      '@isDefaultLocale': false,
      '@languageTag': 'de-DE',
      title: 'localized title 1',
    },
    {
      '@isDefaultLocale': false,
      '@languageTag': 'et-EE',
      title: 'localized title 2',
    },
  ];

  const mappedThreeLocales = [
    { is_default_locale: true, language_tag: 'en-US', title: 'source title' },
    {
      is_default_locale: false,
      language_tag: 'de-DE',
      title: 'localized title 1',
    },
    {
      is_default_locale: false,
      language_tag: 'et-EE',
      title: 'localized title 2',
    },
  ];

  beforeAll(async () => {
    config = createTestConfig();
  });

  afterEach(async () => {
    validateEntityLocalizations.mockReset();
    publishResult = () => undefined;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
  });

  it('called for an entity -> Localization Service is asked for that entity type and ID', async () => {
    // Arrange
    validateEntityLocalizations.mockResolvedValue(validationResponse([]));

    // Act
    await getListItemLocalizationsMetadata(
      config,
      token,
      entityType,
      '42',
    );

    // Assert
    expect(validateEntityLocalizations).toHaveBeenCalledWith(
      { entityId: '42', entityType, serviceId: config.serviceId },
      { Authorization: `Bearer ${token}` },
    );
  });

  it('validation returns an error -> localizations undefined, validation formatted', async () => {
    // Arrange
    validateEntityLocalizations.mockResolvedValue(
      validationResponse([
        {
          message: 'Not localized.',
          fieldName: 'title',
          locale: 'de-DE',
          severity: EntityLocalizationValidationSeverity.Error,
        },
      ]),
    );

    // Act
    const { result, validation } = await getListItemLocalizationsMetadata(
      config,
      token,
      entityType,
      '1',
    );

    // Assert
    expect(result).toBeUndefined();
    expect(validation).toIncludeSameMembers([
      {
        code: undefined,
        context: 'LOCALIZATION',
        message: 'de-DE, title: Not localized.',
        severity: 'ERROR',
      },
    ]);
  });

  it('validation returns a hash without messages -> localizations mapped, validation empty', async () => {
    // Arrange
    validateEntityLocalizations.mockResolvedValue(
      validationResponse([], 'hash'),
    );
    publishResult = () => publishResponse(threeLocales);

    // Act
    const { result, validation } = await getListItemLocalizationsMetadata(
      config,
      token,
      entityType,
      '1',
    );

    // Assert
    expect(validation).toBeEmpty();
    expect(result).toIncludeSameMembers(mappedThreeLocales);
  });

  it('validation returns a hash with a warning -> localizations mapped, warning formatted', async () => {
    // Arrange
    validateEntityLocalizations.mockResolvedValue(
      validationResponse(
        [
          {
            message: 'Not approved.',
            fieldName: 'title',
            locale: 'et-EE',
            severity: EntityLocalizationValidationSeverity.Warning,
          },
        ],
        'hash',
      ),
    );
    publishResult = () => publishResponse(threeLocales);

    // Act
    const { result, validation } = await getListItemLocalizationsMetadata(
      config,
      token,
      entityType,
      '1',
    );

    // Assert
    expect(validation).toIncludeSameMembers([
      {
        code: undefined,
        context: 'LOCALIZATION',
        message: 'et-EE, title: Not approved.',
        severity: 'WARNING',
      },
    ]);
    expect(result).toIncludeSameMembers(mappedThreeLocales);
  });

  it('returned localizations miss key properties -> error thrown', async () => {
    // Arrange
    validateEntityLocalizations.mockResolvedValue(
      validationResponse([], 'hash'),
    );
    publishResult = () =>
      publishResponse([
        { '@defaultLocale': true, '@languageCode': 'en-US', title: 'source' },
      ] as unknown as (GqlLocalization & { title: string })[]);

    // Act
    const error = await rejectionOf(
      getListItemLocalizationsMetadata(
        config,
        token,
        entityType,
        '1',
      ),
    );

    // Assert
    expect(error).toMatchObject(CommonErrors.MissingKeyLocalizationProperties);
  });
});
