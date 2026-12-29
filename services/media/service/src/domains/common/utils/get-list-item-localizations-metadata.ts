import {
  Config,
  LOCALIZATION_IS_DEFAULT_LOCALE,
  LOCALIZATION_LANGUAGE_TAG,
} from '../../../common';
import {
  getLocalizationMappedError,
  getLocalizationsMetadata,
  GqlLocalization,
  mapLocalizationValidationMessages,
  validateLocalizations,
} from './get-localizations-metadata';
import { SnapshotValidationResult } from '../../../publishing';

/** Published localization of a list item whose only localizable field is `title`. */
export interface ListItemLocalization {
  is_default_locale: boolean;
  language_tag: string;
  title: string;
}

/** Localizations of one list item, with their validation. */
export interface ListItemLocalizationsMetadata {
  /** Undefined if the localizations are invalid. */
  result?: ListItemLocalization[];
  validation: SnapshotValidationResult[];
}

interface GqlListItemLocalization extends GqlLocalization {
  title: string;
}

/**
 * Validates and prepares the localizations of one list item (e.g. a genre)
 * for publishing.
 * @param entityType - entity type registered with the Localization Service.
 */
export const getListItemLocalizationsMetadata = async (
  config: Config,
  authToken: string,
  entityType: string,
  entityId: string,
): Promise<ListItemLocalizationsMetadata> => {
  try {
    const { localizations, validation } =
      await getLocalizationsMetadata<GqlListItemLocalization>(
        config,
        authToken,
        entityId,
        entityType,
      );
    return {
      result: validateLocalizations<GqlListItemLocalization>(
        localizations,
      )?.map((l) => ({
        is_default_locale: l[LOCALIZATION_IS_DEFAULT_LOCALE],
        language_tag: l[LOCALIZATION_LANGUAGE_TAG],
        title: l.title,
      })),
      validation: mapLocalizationValidationMessages(validation),
    };
  } catch (e) {
    throw getLocalizationMappedError(e);
  }
};
