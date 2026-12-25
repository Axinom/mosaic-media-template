import { Config } from '../../../common';

export type VideoCdnConfig = Partial<
  Pick<Config, 'videoCdnBaseUrl' | 'videoCdnOriginUrl'>
>;

export interface ManifestUrlResult {
  /** The manifest URL to publish. */
  url: string | null;
  /** Set if a CDN is configured, but the manifest could not be mapped to it. */
  issue?: 'NO_RELATIVE_PATH' | 'OUTSIDE_ORIGIN';
}

const getHost = (url: string): string | null => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

/**
 * Builds the manifest URL to publish. If a CDN is configured, this is the CDN
 * base URL followed by the relative manifest path from the Video Service. The
 * path of the CDN origin URL is removed from it, as the CDN adds it again when
 * it requests the file from the storage.
 *
 * The relative path is raw (not decoded or normalized) and must stay that way,
 * so it is concatenated instead of being processed by a URL parser.
 *
 * @param absoluteUrl manifest URL in the storage; published unchanged if there is no CDN or the manifest cannot be mapped to it.
 * @param relativePath part of the manifest URL after the host, starting with a slash.
 */
export const buildManifestUrl = (
  absoluteUrl: string | null,
  relativePath: string | null,
  { videoCdnBaseUrl, videoCdnOriginUrl }: VideoCdnConfig,
): ManifestUrlResult => {
  if (!videoCdnBaseUrl || !absoluteUrl) {
    return { url: absoluteUrl };
  }
  if (!relativePath) {
    return { url: absoluteUrl, issue: 'NO_RELATIVE_PATH' };
  }

  let cdnPath = relativePath;
  if (videoCdnOriginUrl) {
    const origin = new URL(videoCdnOriginUrl);
    const originPath = origin.pathname.replace(/\/+$/, '');
    if (
      getHost(absoluteUrl) !== origin.host ||
      !relativePath.startsWith(`${originPath}/`)
    ) {
      return { url: absoluteUrl, issue: 'OUTSIDE_ORIGIN' };
    }
    cdnPath = relativePath.slice(originPath.length);
  }

  return { url: videoCdnBaseUrl.replace(/\/+$/, '') + cdnPath };
};
